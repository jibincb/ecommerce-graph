"""Stateless HMAC token auth, scrypt password hashing, and Neo4j store ACL helpers."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any

from fastapi import Header, HTTPException


_PROCESS_FALLBACK_SECRET = secrets.token_hex(32)


def _get_secret() -> bytes:
    raw = os.environ.get("AUTH_SECRET", "").strip()
    if raw:
        return raw.encode("utf-8")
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
    expires_seconds: int = 60 * 60 * 72,
) -> str:
    payload = {
        "sub": email.lower(),
        "role": role,
        "name": name,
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


def ensure_store_access(
    driver: Any,
    store_id: str,
    user: dict[str, Any] | None,
    allow_create: bool = False,
) -> None:
    """Enforce store-level access when a user is signed in (or AUTH_REQUIRED=true)."""
    if user is None:
        if auth_is_required():
            raise HTTPException(status_code=401, detail="Authentication required.")
        return

    if user.get("role") == "admin":
        return

    email = user["sub"]
    records, _, _ = driver.execute_query(
        """
        OPTIONAL MATCH (s:Store {store_id: $store_id})
        OPTIONAL MATCH (:User {email: $email})-[r:CAN_ACCESS]->(s)
        OPTIONAL MATCH (any_user:User)-[:CAN_ACCESS]->(s)
        RETURN s IS NOT NULL AS store_exists,
               r IS NOT NULL AS has_access,
               count(any_user) > 0 AS has_owner
        """,
        store_id=store_id,
        email=email,
    )
    rec = (
        records[0].data()
        if records
        else {"store_exists": False, "has_access": False, "has_owner": False}
    )
    if rec.get("has_access"):
        return

    if allow_create and (not rec.get("store_exists") or not rec.get("has_owner")):
        driver.execute_query(
            """
            MATCH (u:User {email: $email})
            MERGE (s:Store {store_id: $store_id})
            MERGE (u)-[:CAN_ACCESS {role: 'owner'}]->(s)
            """,
            email=email,
            store_id=store_id,
        )
        return

    raise HTTPException(
        status_code=403,
        detail=f"You do not have permission to access store '{store_id}'.",
    )
