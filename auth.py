"""Stateless HMAC token auth, scrypt password hashing, rate limiting, and SQL store ACL helpers."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Any

from fastapi import Header, HTTPException


_PROCESS_FALLBACK_SECRET = secrets.token_hex(32)


def is_production() -> bool:
    env = os.environ.get("ENVIRONMENT", "").strip().lower()
    render = os.environ.get("RENDER", "").strip().lower()
    return env in {"prod", "production"} or render in {"1", "true", "yes"}


def validate_auth_config() -> None:
    """Fail fast on startup in production if AUTH_SECRET is missing or too short."""
    if not is_production():
        return
    raw = os.environ.get("AUTH_SECRET", "").strip()
    if len(raw) < 32:
        raise RuntimeError(
            "AUTH_SECRET must be set to at least 32 characters in production environments."
        )


def _get_secret() -> bytes:
    raw = os.environ.get("AUTH_SECRET", "").strip()
    if raw:
        return raw.encode("utf-8")
    if is_production():
        raise RuntimeError("AUTH_SECRET is required in production.")
    seed = f"{os.environ.get('NEO4J_URI', '')}|{os.environ.get('NEO4J_PASSWORD', '')}"
    if seed != "|":
        return hashlib.sha256(seed.encode("utf-8")).digest()
    return _PROCESS_FALLBACK_SECRET.encode("utf-8")


def auth_is_required() -> bool:
    val = os.environ.get("AUTH_REQUIRED", "true").strip().lower()
    return val not in {"0", "false", "no"}


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
    )
    return f"{salt}${base64.b64encode(dk).decode('ascii')}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt, expected_b64 = stored_hash.split("$", 1)
    except ValueError:
        return False
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
    )
    actual_b64 = base64.b64encode(dk).decode("ascii")
    return hmac.compare_digest(actual_b64, expected_b64)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def create_access_token(
    email: str,
    role: str = "merchant",
    name: str = "",
    token_version: int = 1,
    expires_seconds: int = 60 * 60 * 72,
) -> str:
    payload = {
        "sub": email.lower(),
        "role": role,
        "name": name,
        "tv": int(token_version),
        "exp": int(time.time()) + expires_seconds,
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(
        hmac.new(_get_secret(), body.encode("utf-8"), hashlib.sha256).digest()
    )
    return f"{body}.{sig}"


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        body, sig = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Malformed bearer token.") from exc

    expected_sig = _b64url_encode(
        hmac.new(_get_secret(), body.encode("utf-8"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(status_code=401, detail="Invalid bearer token signature.")

    try:
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid bearer token payload.") from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return payload


def get_optional_user(authorization: str | None = Header(default=None)) -> dict[str, Any] | None:
    if not authorization:
        if auth_is_required():
            raise HTTPException(status_code=401, detail="Authorization Bearer token required.")
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(status_code=401, detail="Authorization header must use Bearer scheme.")
    return decode_access_token(parts[1].strip())


def verify_active_token(accounts_db: Any, user: dict[str, Any] | None) -> dict[str, Any] | None:
    """Confirm the signed-in user still exists and their token_version hasn't been revoked."""
    if user is None:
        return None
    record = accounts_db.get_user(user["sub"])
    if not record:
        raise HTTPException(status_code=401, detail="Account no longer exists. Please sign in again.")
    token_tv = int(user.get("tv", 1))
    if int(record["token_version"]) != token_tv:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return record


def ensure_store_access(
    accounts_db: Any,
    store_id: str,
    user: dict[str, Any] | None,
    allow_create: bool = False,
) -> None:
    """Enforce store-level access against PostgreSQL/SQLite when a user is signed in."""
    if user is None:
        if auth_is_required():
            raise HTTPException(status_code=401, detail="Authentication required.")
        return

    verify_active_token(accounts_db, user)

    if user.get("role") == "admin":
        if allow_create and not accounts_db.store_exists(store_id):
            accounts_db.create_store_for_user(store_id=store_id, email=user["sub"], role="owner")
        return

    email = user["sub"].lower()
    if accounts_db.user_has_store_access(email, store_id):
        return

    if allow_create and (not accounts_db.store_exists(store_id) or not accounts_db.store_has_owner(store_id)):
        accounts_db.create_store_for_user(store_id=store_id, email=email, role="owner")
        return

    raise HTTPException(
        status_code=403,
        detail=f"You do not have permission to access store '{store_id}'.",
    )


class RateLimiter:
    """Simple thread-safe sliding-window rate limiter for auth endpoints."""

    def __init__(self, max_requests: int = 15, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                raise HTTPException(
                    status_code=429,
                    detail="Too many attempts. Please wait a minute and try again.",
                )
            q.append(now)
