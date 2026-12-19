import base64
import csv
import io
import os
import re
import uuid
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from html import escape as html_escape
from itertools import combinations
from typing import Any, Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from neo4j import GraphDatabase
from pydantic import BaseModel, Field

from urllib.parse import urlencode

from accounts_db import AccountsDB
from auth import (
    RateLimiter,
    create_access_token,
    ensure_store_access,
    get_optional_user,
    hash_password,
    is_production,
    validate_auth_config,
    verify_active_token,
    verify_password,
)
from email_service import send_password_reset_email
from graph_pipeline import (
    ensure_store_indexes,
    ingest_store_orders,
    parse_orders_csv_text,
    parse_xlsx_bytes_to_csv_text,
)

load_dotenv()

driver = None
accounts_db: AccountsDB | None = None
auth_rate_limiter = RateLimiter(
    max_requests=int(os.environ.get("AUTH_RATE_LIMIT_MAX", "20")),
    window_seconds=int(os.environ.get("AUTH_RATE_LIMIT_WINDOW_SEC", "60")),
)

STORE_FILTER_P = "(p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default'))"
STORE_FILTER_A = "(a.store_id = $store_id OR (a.store_id IS NULL AND $store_id = 'default'))"
STORE_FILTER_C = "(c.store_id = $store_id OR (c.store_id IS NULL AND $store_id = 'default'))"


def _parse_cors_origins() -> list[str]:
    raw = os.environ.get("CORS_ORIGINS", "").strip()
    if not raw:
        return ["*"]
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    return origins or ["*"]


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return forwarded or (request.client.host if request.client else "unknown")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global driver, accounts_db
    validate_auth_config()
    accounts_db = AccountsDB.from_env()
    accounts_db.init_schema()
    driver = GraphDatabase.driver(
        os.environ["NEO4J_URI"],
        auth=(os.environ["NEO4J_USERNAME"], os.environ["NEO4J_PASSWORD"]),
    )
    ensure_store_indexes(driver)
    if os.environ.get("AUTO_MIGRATE_NEO4J_ACCOUNTS", "true").strip().lower() not in {"0", "false", "no"}:
        accounts_db.migrate_from_neo4j(driver)
    yield
    driver.close()
    accounts_db.close()


app = FastAPI(
    title="Blutrix Store Insights API",
    version="2.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_cors_origins(),
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


def resolve_store_id(
    store_id: str | None = Query(default=None),
    x_store_id: str | None = Header(default=None),
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> str:
    raw = (store_id or x_store_id or "default").strip()
    target = raw or "default"
    ensure_store_access(accounts_db, target, user, allow_create=False)
    return target


def verify_api_key(x_api_key: str | None = Header(default=None)) -> None:
    expected = os.environ.get("API_KEY", "").strip()
    if expected and x_api_key != expected:
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key header.")


class CartRecommendRequest(BaseModel):
    skus: list[str] = Field(min_length=1)
    customer_id: str | None = None
    limit: int = Field(default=5, ge=1, le=20)
    store_id: str | None = None


class CsvIngestBody(BaseModel):
    csv_text: str = Field(min_length=1)
    store_id: str = "default"
    mode: Literal["replace", "append"] = "replace"
    column_mapping: dict[str, str] | None = None
    exclude_non_merchandise: bool = True


class ExcelParseBody(BaseModel):
    file_base64: str = Field(min_length=1)


class AttributionEventBody(BaseModel):
    store_id: str = "default"
    event_type: Literal["impression", "click", "conversion"]
    source: Literal["gateway_ad", "bundle_offer", "replenishment_flow", "cart_upsell"]
    sku: str | None = None
    bundle_skus: list[str] = Field(default_factory=list)
    revenue: float = Field(default=0.0, ge=0.0)


class RegisterBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=6)
    name: str = ""
    role: Literal["merchant", "agency"] = "merchant"
    store_id: str | None = None


class LoginBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


class ShareStoreBody(BaseModel):
    email: str = Field(min_length=3)
    role: Literal["owner", "viewer"] = "viewer"


class CreateStoreBody(BaseModel):
    store_id: str = Field(min_length=1)


class RenameStoreBody(BaseModel):
    new_store_id: str = Field(min_length=1)


class UpdateProfileBody(BaseModel):
    name: str | None = None
    current_password: str | None = None
    new_password: str | None = None


class DeleteAccountBody(BaseModel):
    password: str = Field(min_length=1)


class ForgotPasswordBody(BaseModel):
    email: str = Field(min_length=3)


class ResetPasswordBody(BaseModel):
    token: str = Field(min_length=8)
    new_password: str = Field(min_length=6)


@app.get("/health")
def health():
    driver.verify_connectivity()
    db_ok = accounts_db.ping() if accounts_db is not None else False
    if not db_ok:
        raise HTTPException(status_code=503, detail="Accounts database unavailable.")
    return {"status": "ok", "neo4j": "ok", "accounts_db": accounts_db.backend}


def _user_stores(email: str) -> list[str]:
    return accounts_db.get_user_stores(email)


@app.post("/auth/register")
def register_user(body: RegisterBody, request: Request):
    """Create a merchant or agency user account in PostgreSQL/SQLite and claim an initial store."""
    auth_rate_limiter.check(f"register:{_client_ip(request)}")
    email = body.email.strip().lower()
    if accounts_db.get_user(email):
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    requested_store = (body.store_id or "").strip()
    if requested_store:
        if accounts_db.store_has_owner(requested_store):
            raise HTTPException(
                status_code=409,
                detail=f"Store '{requested_store}' is already claimed. Choose a different store name.",
            )
        sid = requested_store
    else:
        slug = re.sub(r"[^a-z0-9]+", "-", email.split("@")[0]).strip("-") or "store"
        sid = f"{slug}-{uuid.uuid4().hex[:4]}"

    pw_hash = hash_password(body.password)
    name = body.name.strip() or email.split("@")[0]
    created = accounts_db.create_user(
        email=email,
        name=name,
        role=body.role,
        password_hash=pw_hash,
    )
    accounts_db.create_store_for_user(store_id=sid, email=email, role="owner")
    accounts_db.log_event(email, "register", sid)

    token = create_access_token(
        email=email,
        role=body.role,
        name=name,
        token_version=created["token_version"],
    )
    return {
        "access_token": token,
        "user": {"email": email, "name": name, "role": body.role},
        "stores": _user_stores(email),
    }


@app.post("/auth/login")
def login_user(body: LoginBody, request: Request):
    """Verify credentials against PostgreSQL/SQLite and return a signed bearer token."""
    auth_rate_limiter.check(f"login:{_client_ip(request)}")
    email = body.email.strip().lower()
    u = accounts_db.get_user(email)
    if not u or not verify_password(body.password, u["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    accounts_db.log_event(email, "login")
    token = create_access_token(
        email=u["email"],
        role=u["role"],
        name=u["name"],
        token_version=u["token_version"],
    )
    return {
        "access_token": token,
        "user": {"email": u["email"], "name": u["name"], "role": u["role"]},
        "stores": _user_stores(u["email"]),
    }


def _build_reset_url(request: Request, raw_token: str) -> str | None:
    base = os.environ.get("FRONTEND_URL", "").strip().rstrip("/")
    if not base:
        origin = (request.headers.get("origin") or "").strip().rstrip("/")
        if origin.startswith(("http://", "https://")):
            base = origin
    if not base:
        return None
    return f"{base}/?{urlencode({'reset_token': raw_token})}"


@app.post("/auth/forgot-password")
def forgot_password(body: ForgotPasswordBody, request: Request):
    """Generate a single-use password reset token and email a reset link if the account exists."""
    ip = _client_ip(request)
    email = body.email.strip().lower()
    auth_rate_limiter.check(f"forgot:{ip}")
    auth_rate_limiter.check(f"forgot_email:{email}")

    generic_msg = "If an account exists for that email, we've sent a password reset link."
    user = accounts_db.get_user(email)
    if not user:
        return {"status": "ok", "message": generic_msg}

    ttl_minutes = int(os.environ.get("PASSWORD_RESET_TTL_MIN", "30"))
    raw_token = accounts_db.create_password_reset_token(email, ttl_minutes=ttl_minutes)
    reset_url = _build_reset_url(request, raw_token)
    delivery = send_password_reset_email(
        to_email=email,
        reset_token=raw_token,
        reset_url=reset_url,
        ttl_minutes=ttl_minutes,
    )
    accounts_db.log_event(email, "request_password_reset", str(delivery.get("provider", "console")))

    resp: dict[str, Any] = {"status": "ok", "message": generic_msg}
    if not is_production() and not delivery.get("sent"):
        resp["dev_reset_token"] = raw_token
    return resp


@app.post("/auth/reset-password")
def reset_password(body: ResetPasswordBody, request: Request):
    """Verify a single-use reset token, update the password, and revoke older sessions."""
    auth_rate_limiter.check(f"reset:{_client_ip(request)}")
    if len(body.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")

    email = accounts_db.verify_password_reset_token(body.token)
    if not email:
        raise HTTPException(
            status_code=400,
            detail="This reset link or code is invalid or has expired. Please request a new one.",
        )

    new_hash = hash_password(body.new_password)
    updated = accounts_db.update_user(
        email=email,
        password_hash=new_hash,
        bump_token_version=True,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Account not found.")

    accounts_db.mark_password_reset_token_used(body.token)
    accounts_db.log_event(email, "reset_password")
    return {
        "status": "ok",
        "message": "Your password has been updated. Sign in with your new password.",
    }


def _purge_store_graph_data(store_id: str) -> None:
    """Delete all Neo4j analytics nodes belonging to a store."""
    driver.execute_query(
        """
        MATCH (n)
        WHERE (n:Product OR n:Customer OR n:OrderLine OR n:Channel OR n:AttributionEvent)
          AND (n.store_id = $store_id OR (n.store_id IS NULL AND $store_id = 'default'))
        DETACH DELETE n
        """,
        store_id=store_id,
    )
    driver.execute_query("MATCH (s:Store {store_id: $store_id}) DETACH DELETE s", store_id=store_id)


@app.get("/auth/me")
def get_current_account(user: dict[str, Any] | None = Depends(get_optional_user)):
    """Return current authenticated user and accessible stores."""
    if not user:
        return {"authenticated": False, "user": None, "stores": []}
    rec = verify_active_token(accounts_db, user)
    return {
        "authenticated": True,
        "user": {"email": rec["email"], "name": rec["name"], "role": rec["role"]},
        "stores": _user_stores(rec["email"]),
    }


@app.patch("/auth/me")
def update_current_account(
    body: UpdateProfileBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Update the signed-in user's display name and/or password."""
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required.")
    current = verify_active_token(accounts_db, user)
    email = current["email"]

    next_name = None
    if body.name is not None:
        cleaned = body.name.strip()
        if not cleaned:
            raise HTTPException(status_code=400, detail="Display name cannot be empty.")
        next_name = cleaned

    next_pw_hash = None
    bump_tv = False
    if body.new_password is not None:
        if not body.current_password or not verify_password(body.current_password, current["password_hash"]):
            raise HTTPException(status_code=401, detail="Current password is incorrect.")
        if len(body.new_password) < 6:
            raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
        next_pw_hash = hash_password(body.new_password)
        bump_tv = True

    updated = accounts_db.update_user(
        email=email,
        name=next_name,
        password_hash=next_pw_hash,
        bump_token_version=bump_tv,
    )
    accounts_db.log_event(email, "change_password" if bump_tv else "update_profile")
    token = create_access_token(
        email=email,
        role=updated["role"],
        name=updated["name"],
        token_version=updated["token_version"],
    )
    return {
        "access_token": token,
        "user": {"email": email, "name": updated["name"], "role": updated["role"]},
        "stores": _user_stores(email),
    }


@app.post("/auth/delete-account")
def delete_current_account(
    body: DeleteAccountBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Permanently delete the signed-in user account and any stores owned exclusively by them."""
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required.")
    current = verify_active_token(accounts_db, user)
    email = current["email"]
    if not verify_password(body.password, current["password_hash"]):
        raise HTTPException(status_code=401, detail="Password is incorrect.")

    solo_stores = accounts_db.get_solo_owned_stores(email)
    for sid in solo_stores:
        _purge_store_graph_data(sid)
        accounts_db.delete_store(sid)

    accounts_db.delete_user(email)
    accounts_db.log_event(email, "delete_account", ",".join(solo_stores) or None)
    return {"status": "deleted", "deleted_stores": solo_stores}


@app.post("/stores")
def create_store(
    body: CreateStoreBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Create or claim a store workspace for the current user."""
    sid = body.store_id.strip()
    if not sid:
        raise HTTPException(status_code=400, detail="Store name cannot be empty.")
    current_user = user if isinstance(user, dict) else None
    ensure_store_access(accounts_db, sid, current_user, allow_create=True)
    if current_user:
        accounts_db.log_event(current_user["sub"], "create_store", sid)
    return {"status": "ok", "store_id": sid}


@app.patch("/stores/{store_id}")
def rename_store(
    store_id: str,
    body: RenameStoreBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Rename a store workspace in PostgreSQL/SQLite and update all Neo4j analytics nodes."""
    ensure_store_access(accounts_db, store_id, user, allow_create=False)
    new_id = body.new_store_id.strip()
    if not new_id:
        raise HTTPException(status_code=400, detail="New store name cannot be empty.")
    if new_id == store_id:
        return {"status": "ok", "old_store_id": store_id, "store_id": new_id}

    if accounts_db.store_exists(new_id):
        raise HTTPException(status_code=409, detail=f"Store name '{new_id}' is already taken.")

    accounts_db.rename_store(store_id, new_id)
    driver.execute_query(
        "MATCH (s:Store {store_id: $old_id}) SET s.store_id = $new_id",
        old_id=store_id,
        new_id=new_id,
    )
    driver.execute_query(
        """
        MATCH (n)
        WHERE (n:Product OR n:Customer OR n:OrderLine OR n:Channel OR n:AttributionEvent)
          AND (n.store_id = $old_id OR (n.store_id IS NULL AND $old_id = 'default'))
        SET n.store_id = $new_id,
            n.key = CASE
                WHEN n.key IS NOT NULL AND n.key STARTS WITH ($old_id + ':')
                THEN $new_id + substring(n.key, size($old_id))
                ELSE n.key
            END
        """,
        old_id=store_id,
        new_id=new_id,
    )
    if user:
        accounts_db.log_event(user["sub"], "rename_store", f"{store_id} -> {new_id}")
    return {"status": "ok", "old_store_id": store_id, "store_id": new_id}


@app.delete("/stores/{store_id}")
def delete_store(
    store_id: str,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Permanently delete a store workspace and all its order/product/customer data."""
    ensure_store_access(accounts_db, store_id, user, allow_create=False)
    _purge_store_graph_data(store_id)
    accounts_db.delete_store(store_id)
    if user:
        accounts_db.log_event(user["sub"], "delete_store", store_id)
    remaining = _user_stores(user["sub"]) if user else []
    return {"status": "deleted", "deleted_store_id": store_id, "stores": remaining}


@app.post("/stores/{store_id}/share")
def share_store(
    store_id: str,
    body: ShareStoreBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Grant another registered user access to a store."""
    ensure_store_access(accounts_db, store_id, user, allow_create=False)
    target_email = body.email.strip().lower()
    if not accounts_db.get_user(target_email):
        raise HTTPException(status_code=404, detail=f"User '{target_email}' not found.")
    accounts_db.share_store(store_id=store_id, email=target_email, role=body.role)
    if user:
        accounts_db.log_event(user["sub"], "share_store", f"{store_id}:{target_email}:{body.role}")
    return {"status": "ok", "store_id": store_id, "shared_with": target_email, "role": body.role}


@app.get("/stores")
def list_stores(user: dict[str, Any] | None = Depends(get_optional_user)):
    """List stores accessible to the current user enriched with Neo4j product/customer counts."""
    if user:
        verify_active_token(accounts_db, user)
        store_ids = (
            accounts_db.get_all_stores()
            if user.get("role") == "admin"
            else accounts_db.get_user_stores(user["sub"])
        )
        if not store_ids:
            return []
        records, _, _ = driver.execute_query(
            """
            UNWIND $store_ids AS sid
            OPTIONAL MATCH (p:Product)
            WHERE coalesce(p.store_id, 'default') = sid
            OPTIONAL MATCH (c:Customer)
            WHERE coalesce(c.store_id, 'default') = sid
            RETURN sid AS store_id, count(DISTINCT p) AS products, count(DISTINCT c) AS customers
            ORDER BY store_id ASC
            """,
            store_ids=store_ids,
        )
        return [r.data() for r in records]

    query = """
    MATCH (p:Product)
    WITH coalesce(p.store_id, 'default') AS store_id, count(p) AS products
    OPTIONAL MATCH (c:Customer)
    WHERE coalesce(c.store_id, 'default') = store_id
    RETURN store_id, products, count(c) AS customers
    ORDER BY store_id ASC
    """
    records, _, _ = driver.execute_query(query)
    rows = [r.data() for r in records]
    return rows or [{"store_id": "default", "products": 0, "customers": 0}]


@app.get("/gateway-skus")
def get_gateway_skus(
    limit: int = 15,
    sort_by: Literal["gateway_score", "first_order", "ltv", "margin", "bridge"] = "gateway_score",
    store_id: str = Depends(resolve_store_id),
):
    """Products ranked by repeat-purchase power, first-order conversion, LTV, margin, or bridge centrality."""
    order_clause = {
        "gateway_score": "gateway_score DESC, repeat_transitions_triggered DESC",
        "first_order": "first_order_repeat_rate DESC, first_order_gateway_score DESC",
        "ltv": "downstream_margin DESC, avg_first_buyer_ltv DESC",
        "margin": "margin DESC, gateway_score DESC",
        "bridge": "bridge_score DESC, cross_persona_links DESC, gateway_score DESC",
    }[sort_by]

    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.gateway_score IS NOT NULL
    OPTIONAL MATCH (:Product)-[f:FOLLOWED_FROM]->(p)
    WITH p,
         coalesce(sum(f.transitions), 0) AS repeat_transitions_triggered,
         coalesce(sum(f.first_order_transitions), 0) AS first_order_transitions,
         round(coalesce(sum(f.downstream_revenue), 0.0), 2) AS downstream_revenue,
         round(coalesce(sum(f.downstream_margin), 0.0), 2) AS downstream_margin,
         round(avg(f.median_days_between), 1) AS avg_days_to_repeat
    RETURN
        p.sku AS sku,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        coalesce(p.cost, round(p.price * 0.35, 2)) AS cost,
        coalesce(p.margin, round(p.price * 0.65, 2)) AS margin,
        coalesce(p.margin_pct, 0.65) AS margin_pct,
        coalesce(p.cost_estimated, true) AS cost_estimated,
        round(coalesce(p.gateway_score, 0.0), 4) AS gateway_score,
        round(coalesce(p.first_order_gateway_score, p.gateway_score), 4) AS first_order_gateway_score,
        coalesce(p.first_order_buyers, 0) AS first_order_buyers,
        coalesce(p.first_order_repeat_buyers, 0) AS first_order_repeat_buyers,
        round(coalesce(p.first_order_repeat_rate, 0.0), 4) AS first_order_repeat_rate,
        round(coalesce(p.avg_first_buyer_ltv, p.price), 2) AS avg_first_buyer_ltv,
        coalesce(
            p.sample_confidence,
            CASE
                WHEN coalesce(p.first_order_buyers, 0) >= 30 THEN 'high'
                WHEN coalesce(p.first_order_buyers, 0) >= 10 THEN 'medium'
                ELSE 'low'
            END
        ) AS sample_confidence,
        round(coalesce(p.smoothed_repeat_rate, p.first_order_repeat_rate, 0.0), 4) AS smoothed_repeat_rate,
        round(coalesce(p.smoothed_avg_ltv, p.avg_first_buyer_ltv, p.price), 2) AS smoothed_avg_ltv,
        round(coalesce(p.smoothed_max_cpa_ltv, p.max_cpa_ltv, coalesce(p.avg_first_buyer_ltv, p.price) * coalesce(p.margin_pct, 0.65)), 2) AS smoothed_max_cpa_ltv,
        p.persona_cluster AS persona_cluster,
        round(coalesce(p.bridge_score, 0.0), 4) AS bridge_score,
        coalesce(p.cross_persona_links, 0) AS cross_persona_links,
        coalesce(p.is_bridge_sku, false) AS is_bridge_sku,
        coalesce(p.return_count, 0) AS return_count,
        round(coalesce(p.return_rate, 0.0), 4) AS return_rate,
        p.avg_rating AS avg_rating,
        p.inventory_qty AS inventory_qty,
        p.daily_velocity AS daily_velocity,
        p.days_of_stock_left AS days_of_stock_left,
        p.stockout_risk AS stockout_risk,
        coalesce(p.toxic_warning, false) AS toxic_warning,
        round(coalesce(p.max_cpa_first_order, p.margin, p.price * 0.65), 2) AS max_cpa_first_order,
        round(coalesce(p.max_cpa_ltv, coalesce(p.avg_first_buyer_ltv, p.price) * coalesce(p.margin_pct, 0.65)), 2) AS max_cpa_ltv,
        repeat_transitions_triggered,
        first_order_transitions,
        downstream_revenue,
        downstream_margin,
        avg_days_to_repeat,
        coalesce(p.reorder_count, 0) AS reorder_count,
        p.median_reorder_days AS median_reorder_days,
        round(coalesce(p.subscription_share, 0.0), 4) AS subscription_share,
        p.organic_median_reorder_days AS organic_median_reorder_days
    ORDER BY {order_clause}
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, limit=limit)
    return [r.data() for r in records]


@app.get("/bridge-skus")
def get_bridge_skus(limit: int = 10, store_id: str = Depends(resolve_store_id)):
    """Bridge SKUs ranked by Betweenness Centrality connecting distinct buyer personas."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P}
    OPTIONAL MATCH (p)-[s:SIMILAR_BUNDLE]-(other:Product)
    WHERE other.persona_cluster IS NOT NULL AND other.persona_cluster <> p.persona_cluster
    RETURN
        p.sku AS sku,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        p.persona_cluster AS persona_cluster,
        round(coalesce(p.bridge_score, 0.0), 4) AS bridge_score,
        coalesce(p.cross_persona_links, 0) AS cross_persona_links,
        coalesce(p.is_bridge_sku, false) AS is_bridge_sku,
        collect(DISTINCT other.category)[0..4] AS bridged_categories
    ORDER BY bridge_score DESC, cross_persona_links DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, limit=limit)
    return [r.data() for r in records]


@app.get("/bundles")
def get_bundle_opportunities(
    min_score: float = 0.2,
    limit: int = 15,
    discount_pct: float = Query(default=0.12, ge=0.0, le=0.5),
    store_id: str = Depends(resolve_store_id),
):
    """High-affinity product pairs with margin analysis and suggested bundle pricing."""
    query = f"""
    MATCH (a:Product)-[s:SIMILAR_BUNDLE]->(b:Product)
    WHERE {STORE_FILTER_A} AND a.sku < b.sku AND s.score >= $min_score
    OPTIONAL MATCH (a)-[c:CO_PURCHASED]-(b)
    WITH a, b, s.score AS similarity_score, coalesce(c.same_cart_orders, 0) AS same_cart_orders
    WITH a, b, similarity_score, same_cart_orders,
         round(a.price + b.price, 2) AS combined_price,
         round(coalesce(a.cost, a.price * 0.35) + coalesce(b.cost, b.price * 0.35), 2) AS combined_cost
    WITH a, b, similarity_score, same_cart_orders, combined_price, combined_cost,
         round(combined_price * (1.0 - $discount_pct), 2) AS suggested_bundle_price
    RETURN
        a.sku AS sku_a,
        a.name AS product_a,
        b.sku AS sku_b,
        b.name AS product_b,
        combined_price,
        combined_cost,
        suggested_bundle_price,
        round(suggested_bundle_price - combined_cost, 2) AS bundle_margin,
        CASE
            WHEN suggested_bundle_price > 0
            THEN round((suggested_bundle_price - combined_cost) / suggested_bundle_price, 4)
            ELSE 0.0
        END AS bundle_margin_pct,
        round(similarity_score, 3) AS similarity_score,
        same_cart_orders,
        CASE
            WHEN same_cart_orders <= 2 THEN 'hidden_cross_order_bundle'
            ELSE 'frequent_same_cart_bundle'
        END AS insight_type
    ORDER BY similarity_score DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(
        query,
        store_id=store_id,
        min_score=min_score,
        limit=limit,
        discount_pct=discount_pct,
    )
    return [r.data() for r in records]


@app.get("/bundles/kits")
def get_routine_kits(
    discount_pct: float = Query(default=0.15, ge=0.0, le=0.5),
    limit: int = 6,
    store_id: str = Depends(resolve_store_id),
):
    """Build 3-SKU routine kits per buyer persona cluster with margin-safe discount pricing."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.persona_cluster IS NOT NULL
    OPTIONAL MATCH (p)-[s:SIMILAR_BUNDLE]-(other:Product)
    WHERE other.persona_cluster = p.persona_cluster
    WITH p, coalesce(avg(s.score), 0.35) AS avg_cluster_sim
    RETURN p.persona_cluster AS persona_id,
           p.sku AS sku,
           p.name AS name,
           p.category AS category,
           p.price AS price,
           coalesce(p.cost, round(p.price * 0.35, 2)) AS cost,
           coalesce(p.gateway_score, 0.0) AS gateway_score,
           avg_cluster_sim
    ORDER BY persona_id ASC, gateway_score DESC
    """
    records, _, _ = driver.execute_query(query, store_id=store_id)
    by_persona: dict[int, list[dict]] = {}
    for rec in records:
        d = rec.data()
        by_persona.setdefault(d["persona_id"], []).append(d)

    kits = []
    for persona_id, items in sorted(by_persona.items()):
        if len(items) < 3:
            continue
        # Rank top 3-SKU combination inside the persona anchored by the highest gateway SKU
        top_pool = items[:5]
        best_combo = None
        best_score = -1.0
        for combo in combinations(top_pool, 3):
            score = sum(x["gateway_score"] + x["avg_cluster_sim"] for x in combo)
            if score > best_score:
                best_score = score
                best_combo = combo
        if not best_combo:
            continue
        combined_price = round(sum(x["price"] for x in best_combo), 2)
        combined_cost = round(sum(x["cost"] for x in best_combo), 2)
        suggested_price = round(combined_price * (1.0 - discount_pct), 2)
        kit_margin = round(suggested_price - combined_cost, 2)
        kits.append(
            {
                "persona_id": persona_id,
                "kit_name": f"{best_combo[0]['category']} 3-Step Routine",
                "skus": [x["sku"] for x in best_combo],
                "products": [{"sku": x["sku"], "name": x["name"], "price": x["price"]} for x in best_combo],
                "combined_price": combined_price,
                "suggested_kit_price": suggested_price,
                "discount_pct": round(discount_pct * 100),
                "kit_margin": kit_margin,
                "kit_margin_pct": round(kit_margin / suggested_price, 4) if suggested_price > 0 else 0.0,
                "avg_similarity": round(sum(x["avg_cluster_sim"] for x in best_combo) / 3, 3),
            }
        )
    return kits[:limit]


@app.get("/personas")
def get_buyer_personas(store_id: str = Depends(resolve_store_id)):
    """Louvain product communities enriched with customer segment counts & LTV."""
    prod_query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.persona_cluster IS NOT NULL
    WITH p ORDER BY p.gateway_score DESC
    RETURN
        p.persona_cluster AS persona_id,
        count(p) AS sku_count,
        round(avg(p.price), 2) AS avg_sku_price,
        collect({{
            sku: p.sku,
            name: p.name,
            price: p.price,
            gateway_score: round(coalesce(p.gateway_score, 0.0), 4)
        }}) AS products
    ORDER BY sku_count DESC
    """
    cust_query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C} AND c.persona_cluster IS NOT NULL
    RETURN
        c.persona_cluster AS persona_id,
        count(c) AS customer_count,
        sum(CASE WHEN c.segment = 'vip_repeat' THEN 1 ELSE 0 END) AS vip_count,
        sum(CASE WHEN c.churn_risk = 'high' THEN 1 ELSE 0 END) AS high_churn_count,
        round(avg(c.total_spend), 2) AS avg_customer_ltv
    """
    prod_records, _, _ = driver.execute_query(prod_query, store_id=store_id)
    cust_records, _, _ = driver.execute_query(cust_query, store_id=store_id)
    cust_map = {r["persona_id"]: r.data() for r in cust_records}

    results = []
    for r in prod_records:
        row = r.data()
        cm = cust_map.get(row["persona_id"], {})
        row["customer_count"] = cm.get("customer_count", 0)
        row["vip_count"] = cm.get("vip_count", 0)
        row["high_churn_count"] = cm.get("high_churn_count", 0)
        row["avg_customer_ltv"] = cm.get("avg_customer_ltv", 0.0)
        results.append(row)
    return results


@app.get("/recommend/{sku}")
def recommend_for_sku(sku: str, store_id: str = Depends(resolve_store_id)):
    """Next-best-product recommendations with follow-up timing and replenishment cadence."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.sku = $sku
    OPTIONAL MATCH (p)-[s:SIMILAR_BUNDLE]->(sim:Product)
    WITH p, s, sim
    ORDER BY s.score DESC
    WITH p, collect({{
        sku: sim.sku,
        name: sim.name,
        price: sim.price,
        similarity: round(s.score, 3)
    }}) AS similar_bundles
    OPTIONAL MATCH (nxt:Product)-[f:FOLLOWED_FROM]->(p)
    WITH p, similar_bundles, nxt, f
    ORDER BY f.transitions DESC
    RETURN
        p.sku AS sku,
        p.name AS name,
        round(coalesce(p.gateway_score, 0.0), 4) AS gateway_score,
        coalesce(p.reorder_count, 0) AS reorder_count,
        p.median_reorder_days AS median_reorder_days,
        similar_bundles[0..4] AS top_bundles,
        collect({{
            sku: nxt.sku,
            name: nxt.name,
            price: nxt.price,
            repeat_transitions: f.transitions,
            median_days_between: f.median_days_between,
            downstream_revenue: round(coalesce(f.downstream_revenue, 0.0), 2)
        }})[0..4] AS top_next_order_skus
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, sku=sku.upper())
    if not records:
        raise HTTPException(status_code=404, detail=f"SKU '{sku}' not found.")
    return records[0].data()


@app.post("/recommend/cart")
def recommend_for_cart(
    body: CartRecommendRequest,
    store_id_dep: str = Depends(resolve_store_id),
):
    """Cart-aware multi-SKU recommendations excluding cart items and prior customer purchases."""
    store_id = (body.store_id or store_id_dep).strip() or "default"
    cart_skus = [s.strip().upper() for s in body.skus if s.strip()]
    if not cart_skus:
        raise HTTPException(status_code=400, detail="At least one valid SKU is required.")

    excluded = set(cart_skus)
    if body.customer_id:
        hist_records, _, _ = driver.execute_query(
            f"""
            MATCH (p:Product)-[:PURCHASED_BY]->(c:Customer)
            WHERE {STORE_FILTER_C} AND c.customer_id = $cid
            RETURN p.sku AS sku
            """,
            store_id=store_id,
            cid=body.customer_id.strip(),
        )
        excluded.update(r["sku"] for r in hist_records)

    query = f"""
    MATCH (src:Product)
    WHERE {STORE_FILTER_P.replace('p.', 'src.')} AND src.sku IN $cart_skus
    OPTIONAL MATCH (src)-[s:SIMILAR_BUNDLE]->(cand1:Product)
    WHERE NOT cand1.sku IN $excluded
      AND (cand1.inventory_qty IS NULL OR cand1.inventory_qty > 0)
    OPTIONAL MATCH (cand2:Product)-[f:FOLLOWED_FROM]->(src)
    WHERE NOT cand2.sku IN $excluded
      AND (cand2.inventory_qty IS NULL OR cand2.inventory_qty > 0)
    WITH collect({{
            sku: cand1.sku,
            name: cand1.name,
            price: cand1.price,
            category: cand1.category,
            inventory_qty: cand1.inventory_qty,
            score: s.score * 10.0,
            days: null,
            reason: 'affinity'
         }}) +
         collect({{
            sku: cand2.sku,
            name: cand2.name,
            price: cand2.price,
            category: cand2.category,
            inventory_qty: cand2.inventory_qty,
            score: toFloat(f.transitions),
            days: f.median_days_between,
            reason: 'next_order'
         }}) AS candidates
    UNWIND candidates AS c
    WITH c WHERE c.sku IS NOT NULL
    RETURN
        c.sku AS sku,
        c.name AS name,
        c.price AS price,
        c.category AS category,
        c.inventory_qty AS inventory_qty,
        round(sum(c.score), 2) AS recommendation_score,
        round(avg(c.days), 1) AS suggested_timing_days,
        collect(DISTINCT c.reason) AS signals
    ORDER BY recommendation_score DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(
        query,
        store_id=store_id,
        cart_skus=cart_skus,
        excluded=sorted(excluded),
        limit=body.limit,
    )
    return {
        "store_id": store_id,
        "cart_skus": cart_skus,
        "excluded_skus": sorted(excluded),
        "recommendations": [r.data() for r in records],
    }


@app.get("/replenishment")
def get_replenishment_candidates(
    limit: int = 12,
    organic_only: bool = False,
    store_id: str = Depends(resolve_store_id),
):
    """Products ranked by same-SKU repeat purchases and reorder cadence (separating organic vs. subscription reorders)."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P}
      AND coalesce(p.reorder_count, 0) > 0
      AND (NOT $organic_only OR coalesce(p.organic_reorder_count, p.reorder_count, 0) > 0)
    RETURN
        p.sku AS sku,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        coalesce(p.margin, round(p.price * 0.65, 2)) AS margin,
        p.reorder_count AS reorder_count,
        coalesce(p.reorder_customers, 0) AS reorder_customers,
        p.avg_reorder_days AS avg_reorder_days,
        p.median_reorder_days AS median_reorder_days,
        coalesce(p.organic_reorder_count, p.reorder_count, 0) AS organic_reorder_count,
        coalesce(p.subscription_reorder_count, 0) AS subscription_reorder_count,
        round(coalesce(p.subscription_share, 0.0), 4) AS subscription_share,
        p.organic_avg_reorder_days AS organic_avg_reorder_days,
        p.organic_median_reorder_days AS organic_median_reorder_days,
        round(p.price * p.reorder_count, 2) AS replenishment_revenue
    ORDER BY
        CASE WHEN $organic_only THEN coalesce(p.organic_reorder_count, p.reorder_count, 0) ELSE p.reorder_count END DESC,
        replenishment_revenue DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, limit=limit, organic_only=organic_only)
    return [r.data() for r in records]


@app.get("/customers/segments")
def get_customer_segments(
    limit: int = 25,
    store_id: str = Depends(resolve_store_id),
):
    """Customer cohort breakdown (1-and-done vs repeat vs VIP) and overdue churn alerts."""
    summary_query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C}
    RETURN
        count(c) AS total_customers,
        round(avg(c.total_spend), 2) AS avg_ltv,
        round(sum(c.total_spend), 2) AS total_revenue,
        sum(CASE WHEN c.segment = 'vip_repeat' THEN 1 ELSE 0 END) AS vip_repeat_count,
        sum(CASE WHEN c.segment = 'repeat' THEN 1 ELSE 0 END) AS repeat_count,
        sum(CASE WHEN c.segment = 'one_and_done' THEN 1 ELSE 0 END) AS one_and_done_count,
        sum(CASE WHEN c.churn_risk = 'high' THEN 1 ELSE 0 END) AS high_churn_count,
        sum(CASE WHEN c.churn_risk = 'medium' THEN 1 ELSE 0 END) AS medium_churn_count,
        sum(CASE WHEN c.churn_risk = 'low' THEN 1 ELSE 0 END) AS low_churn_count
    """
    at_risk_query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C} AND c.churn_risk IN ['high', 'medium']
    RETURN
        c.customer_id AS customer_id,
        c.segment AS segment,
        c.persona_cluster AS persona_cluster,
        c.first_order_sku AS first_order_sku,
        c.order_count AS order_count,
        c.total_spend AS total_spend,
        c.last_order_date AS last_order_date,
        c.days_since_last_order AS days_since_last_order,
        c.expected_reorder_days AS expected_reorder_days,
        c.churn_risk AS churn_risk
    ORDER BY
        CASE c.churn_risk WHEN 'high' THEN 0 ELSE 1 END,
        c.total_spend DESC
    LIMIT $limit
    """
    summary_recs, _, _ = driver.execute_query(summary_query, store_id=store_id)
    risk_recs, _, _ = driver.execute_query(at_risk_query, store_id=store_id, limit=limit)
    summary = summary_recs[0].data() if summary_recs else {}
    return {"summary": summary, "at_risk_customers": [r.data() for r in risk_recs]}


@app.get("/channels")
def get_channel_roi(store_id: str = Depends(resolve_store_id)):
    """Acquisition channel & promo discount ROI ranked by VIP repeat conversion and LTV."""
    query = """
    MATCH (ch:Channel)
    WHERE ch.store_id = $store_id OR (ch.store_id IS NULL AND $store_id = 'default')
    RETURN
        ch.name AS channel,
        ch.customers AS customers,
        ch.vip_count AS vip_count,
        ch.repeat_count AS repeat_count,
        ch.one_and_done_count AS one_and_done_count,
        round(coalesce(ch.vip_rate, 0.0), 4) AS vip_rate,
        round(coalesce(ch.repeat_rate, 0.0), 4) AS repeat_rate,
        round(coalesce(ch.avg_ltv, 0.0), 2) AS avg_ltv,
        round(coalesce(ch.total_revenue, 0.0), 2) AS total_revenue,
        round(coalesce(ch.avg_discount_pct, 0.0), 1) AS avg_discount_pct,
        coalesce(ch.returns, 0) AS returns
    ORDER BY vip_rate DESC, avg_ltv DESC
    """
    records, _, _ = driver.execute_query(query, store_id=store_id)
    return [r.data() for r in records]


@app.get("/customers/future-vips")
def get_future_vips(
    limit: int = 15,
    min_score: float = 0.25,
    store_id: str = Depends(resolve_store_id),
):
    """1-order buyers whose purchase and channel signature closely matches existing VIPs."""
    query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C}
      AND c.segment = 'one_and_done'
      AND coalesce(c.future_vip_score, 0.0) >= $min_score
    RETURN
        c.customer_id AS customer_id,
        c.first_order_sku AS first_order_sku,
        coalesce(c.traffic_source, 'Direct / Unknown') AS traffic_source,
        c.total_spend AS total_spend,
        c.first_order_date AS first_order_date,
        round(c.future_vip_score, 4) AS future_vip_score,
        coalesce(c.future_vip_reason, '') AS future_vip_reason
    ORDER BY future_vip_score DESC, c.total_spend DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, min_score=min_score, limit=limit)
    return [r.data() for r in records]


@app.get("/journeys/{sku}")
def get_sku_journeys(sku: str, store_id: str = Depends(resolve_store_id)):
    """Neighborhood graph (nodes + edges) and 3-step customer journey paths starting from SKU."""
    target_sku = sku.upper()
    graph_query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.sku = $sku
    OPTIONAL MATCH (nxt:Product)-[f:FOLLOWED_FROM]->(p)
    WITH p, collect({{
        sku: nxt.sku, name: nxt.name, category: nxt.category,
        price: nxt.price, persona_cluster: nxt.persona_cluster,
        transitions: f.transitions, median_days: f.median_days_between
    }})[0..5] AS next_links
    OPTIONAL MATCH (p)-[s:SIMILAR_BUNDLE]->(sim:Product)
    WITH p, next_links, s, sim ORDER BY s.score DESC
    RETURN
        p.sku AS sku,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        p.persona_cluster AS persona_cluster,
        round(coalesce(p.gateway_score, 0.0), 4) AS gateway_score,
        round(coalesce(p.bridge_score, 0.0), 4) AS bridge_score,
        coalesce(p.is_bridge_sku, false) AS is_bridge_sku,
        next_links,
        collect({{
            sku: sim.sku, name: sim.name, category: sim.category,
            price: sim.price, persona_cluster: sim.persona_cluster,
            score: round(s.score, 3)
        }})[0..5] AS bundle_links
    """
    g_recs, _, _ = driver.execute_query(graph_query, store_id=store_id, sku=target_sku)
    if not g_recs:
        raise HTTPException(status_code=404, detail=f"SKU '{sku}' not found.")
    center = g_recs[0].data()

    # Build 3-step multi-hop journey paths from OrderLine ledger
    orders_query = """
    MATCH (o:OrderLine)
    WHERE (o.store_id = $store_id OR (o.store_id IS NULL AND $store_id = 'default'))
      AND coalesce(o.is_returned, false) = false
    RETURN o.customer_id AS cid, o.order_date AS odate, o.order_id AS oid, o.sku AS sku, o.product_name AS name
    ORDER BY odate ASC, oid ASC
    """
    o_recs, _, _ = driver.execute_query(orders_query, store_id=store_id)
    sku_names = {center["sku"]: center["name"]}
    cust_orders: dict[str, dict[tuple[str, str], list[str]]] = defaultdict(lambda: defaultdict(list))
    for rec in o_recs:
        d = rec.data()
        sku_names[d["sku"]] = d["name"]
        cust_orders[d["cid"]][(d["odate"], d["oid"])].append(d["sku"])

    starters = 0
    hop2_counts: Counter[str] = Counter()
    path_counts: Counter[tuple[str, ...]] = Counter()
    for order_map in cust_orders.values():
        ordered = [sorted(set(skus)) for _, skus in sorted(order_map.items())]
        if not ordered or target_sku not in ordered[0]:
            continue
        starters += 1
        if len(ordered) >= 2:
            step2 = next((s for s in ordered[1] if s != target_sku), ordered[1][0])
            hop2_counts[step2] += 1
            if len(ordered) >= 3:
                step3 = next((s for s in ordered[2] if s not in {target_sku, step2}), ordered[2][0])
                path_counts[(target_sku, step2, step3)] += 1
            else:
                path_counts[(target_sku, step2)] += 1

    paths = [
        {
            "steps": [{"sku": s, "name": sku_names.get(s, s)} for s in path],
            "customers": cnt,
            "share": round(cnt / starters, 4) if starters > 0 else 0.0,
        }
        for path, cnt in path_counts.most_common(6)
    ]

    return {
        "center": {
            "sku": center["sku"],
            "name": center["name"],
            "category": center["category"],
            "price": center["price"],
            "persona_cluster": center["persona_cluster"],
            "gateway_score": center["gateway_score"],
            "bridge_score": center["bridge_score"],
            "is_bridge_sku": center["is_bridge_sku"],
        },
        "next_links": [x for x in center["next_links"] if x.get("sku")],
        "bundle_links": [x for x in center["bundle_links"] if x.get("sku")],
        "starters": starters,
        "repeat_buyers": sum(hop2_counts.values()),
        "paths": paths,
    }


@app.get("/insights/opportunity")
def get_revenue_opportunity(store_id: str = Depends(resolve_store_id)):
    """Estimate monthly revenue upside across missed bundles, churn win-backs, and refills."""
    cust_q = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C}
    RETURN
        sum(CASE WHEN c.segment = 'one_and_done' THEN 1 ELSE 0 END) AS one_and_done,
        sum(CASE WHEN c.churn_risk = 'high' THEN 1 ELSE 0 END) AS high_churn,
        round(avg(c.avg_order_value), 2) AS avg_aov
    """
    bundle_q = f"""
    MATCH (a:Product)-[s:SIMILAR_BUNDLE]->(b:Product)
    WHERE {STORE_FILTER_A} AND a.sku < b.sku
    OPTIONAL MATCH (a)-[c:CO_PURCHASED]-(b)
    WITH a, b, s.score AS score, coalesce(c.same_cart_orders, 0) AS same_cart
    WHERE same_cart <= 2
    RETURN round(avg(a.price + b.price) * 0.88, 2) AS avg_bundle_price, count(*) AS missed_bundles
    """
    refill_q = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P}
    RETURN
        round(sum(coalesce(p.reorder_count, 0) * p.price), 2) AS refill_rev,
        sum(CASE WHEN coalesce(p.toxic_warning, false) THEN 1 ELSE 0 END) AS toxic_skus,
        sum(CASE WHEN p.inventory_qty IS NOT NULL AND p.inventory_qty <= 0 THEN 1 ELSE 0 END) AS out_of_stock_skus,
        sum(CASE WHEN p.stockout_risk = 'low_runway' THEN 1 ELSE 0 END) AS low_runway_skus,
        sum(CASE WHEN coalesce(p.is_bridge_sku, false) THEN 1 ELSE 0 END) AS bridge_skus
    """
    c_rec = driver.execute_query(cust_q, store_id=store_id)[0]
    b_rec = driver.execute_query(bundle_q, store_id=store_id)[0]
    r_rec = driver.execute_query(refill_q, store_id=store_id)[0]

    c_d = c_rec[0].data() if c_rec else {}
    b_d = b_rec[0].data() if b_rec else {}
    r_d = r_rec[0].data() if r_rec else {}

    one_and_done = c_d.get("one_and_done") or 0
    high_churn = c_d.get("high_churn") or 0
    avg_aov = c_d.get("avg_aov") or 30.0
    avg_bundle = b_d.get("avg_bundle_price") or 45.0
    refill_rev = r_d.get("refill_rev") or 0.0

    # Conservative 15% conversion uplift assumptions
    bundle_upside = round(one_and_done * 0.15 * avg_bundle, 2)
    winback_upside = round(high_churn * 0.20 * avg_aov, 2)
    refill_upside = round(refill_rev * 0.25, 2)
    return {
        "total_opportunity": round(bundle_upside + winback_upside + refill_upside, 2),
        "bundle_upside": bundle_upside,
        "winback_upside": winback_upside,
        "refill_upside": refill_upside,
        "missed_bundles": b_d.get("missed_bundles") or 0,
        "toxic_skus": r_d.get("toxic_skus") or 0,
        "out_of_stock_skus": r_d.get("out_of_stock_skus") or 0,
        "low_runway_skus": r_d.get("low_runway_skus") or 0,
        "bridge_skus": r_d.get("bridge_skus") or 0,
    }


@app.get("/insights/cohort-compare")
def get_cohort_comparison(
    window_days: int = Query(default=60, ge=7, le=365),
    store_id: str = Depends(resolve_store_id),
):
    """Compare recent window vs prior window performance from the OrderLine ledger."""
    records, _, _ = driver.execute_query(
        """
        MATCH (o:OrderLine)
        WHERE (o.store_id = $store_id OR (o.store_id IS NULL AND $store_id = 'default'))
          AND coalesce(o.is_returned, false) = false
        RETURN o.order_id AS order_id,
               o.customer_id AS customer_id,
               o.order_date AS order_date,
               o.price * o.qty AS line_rev
        """,
        store_id=store_id,
    )
    rows = [r.data() for r in records]
    if not rows:
        return {"window_days": window_days, "recent": {}, "prior": {}, "deltas": {}}

    max_dt = max(date.fromisoformat(r["order_date"][:10]) for r in rows)
    recent_start = max_dt - timedelta(days=window_days - 1)
    prior_end = recent_start - timedelta(days=1)
    prior_start = prior_end - timedelta(days=window_days - 1)

    def summarize(start_d: date, end_d: date) -> dict[str, Any]:
        orders: dict[str, float] = defaultdict(float)
        cust_orders: dict[str, set[str]] = defaultdict(set)
        for r in rows:
            d = date.fromisoformat(r["order_date"][:10])
            if start_d <= d <= end_d:
                orders[r["order_id"]] += float(r["line_rev"])
                cust_orders[r["customer_id"]].add(r["order_id"])
        order_cnt = len(orders)
        cust_cnt = len(cust_orders)
        rev = round(sum(orders.values()), 2)
        repeat_custs = sum(1 for oids in cust_orders.values() if len(oids) >= 2)
        return {
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
            "orders": order_cnt,
            "customers": cust_cnt,
            "revenue": rev,
            "aov": round(rev / order_cnt, 2) if order_cnt else 0.0,
            "repeat_rate": round(repeat_custs / cust_cnt, 4) if cust_cnt else 0.0,
        }

    recent = summarize(recent_start, max_dt)
    prior = summarize(prior_start, prior_end)

    def pct_delta(cur: float, prev: float) -> float:
        if prev <= 0:
            return 0.0
        return round((cur - prev) / prev, 4)

    return {
        "window_days": window_days,
        "recent": recent,
        "prior": prior,
        "deltas": {
            "revenue_pct": pct_delta(recent["revenue"], prior["revenue"]),
            "orders_pct": pct_delta(recent["orders"], prior["orders"]),
            "aov_pct": pct_delta(recent["aov"], prior["aov"]),
            "repeat_rate_pts": round(recent["repeat_rate"] - prior["repeat_rate"], 4),
        },
    }


@app.get("/insights/discount-impact")
def get_discount_impact(store_id: str = Depends(resolve_store_id)):
    """Compare repeat rate, VIP conversion, and LTV across full-price vs. discounted first orders."""
    records, _, _ = driver.execute_query(
        """
        MATCH (c:Customer)
        WHERE (c.store_id = $store_id OR (c.store_id IS NULL AND $store_id = 'default'))
        RETURN
            coalesce(c.avg_discount_pct, 0.0) AS discount_pct,
            coalesce(c.order_count, 1) AS order_count,
            coalesce(c.total_spend, 0.0) AS total_spend,
            coalesce(c.total_margin, 0.0) AS total_margin,
            c.segment AS segment
        """,
        store_id=store_id,
    )
    buckets: dict[str, list[dict[str, Any]]] = {
        "Full price (0% off)": [],
        "Light promo (1-15% off)": [],
        "Heavy discount (>15% off)": [],
    }
    for rec in records:
        row = rec.data()
        disc = float(row.get("discount_pct") or 0.0)
        if disc <= 0.01:
            buckets["Full price (0% off)"].append(row)
        elif disc <= 15.0:
            buckets["Light promo (1-15% off)"].append(row)
        else:
            buckets["Heavy discount (>15% off)"].append(row)

    out = []
    for label, group in buckets.items():
        n = len(group)
        if n == 0:
            continue
        repeats = sum(1 for r in group if (r.get("order_count") or 1) >= 2)
        vips = sum(1 for r in group if (r.get("order_count") or 1) >= 3)
        avg_ltv = round(sum(float(r.get("total_spend") or 0.0) for r in group) / n, 2)
        avg_margin = round(sum(float(r.get("total_margin") or 0.0) for r in group) / n, 2)
        out.append(
            {
                "tier": label,
                "customers": n,
                "repeat_rate": round(repeats / n, 4),
                "vip_rate": round(vips / n, 4),
                "avg_ltv": avg_ltv,
                "avg_margin": avg_margin,
            }
        )
    return out


@app.get("/insights/alerts")
def get_store_alerts(store_id: str = Depends(resolve_store_id)):
    """Return prioritized, actionable store health and revenue alerts."""
    prod_recs, _, _ = driver.execute_query(
        f"""
        MATCH (p:Product)
        WHERE {STORE_FILTER_P}
        RETURN p.sku AS sku,
               p.name AS name,
               p.gateway_score AS gateway_score,
               p.inventory_qty AS inventory_qty,
               p.days_of_stock_left AS days_of_stock_left,
               p.stockout_risk AS stockout_risk,
               coalesce(p.toxic_warning, false) AS toxic_warning,
               round(coalesce(p.return_rate, 0.0), 4) AS return_rate
        ORDER BY coalesce(p.gateway_score, 0.0) DESC
        """,
        store_id=store_id,
    )
    cust_recs, _, _ = driver.execute_query(
        f"""
        MATCH (c:Customer)
        WHERE {STORE_FILTER_C}
        RETURN
            sum(CASE WHEN c.churn_risk = 'high' AND c.order_count >= 3 THEN 1 ELSE 0 END) AS overdue_vips,
            sum(CASE WHEN c.churn_risk = 'high' THEN 1 ELSE 0 END) AS high_churn
        """,
        store_id=store_id,
    )

    alerts: list[dict[str, Any]] = []
    for r in prod_recs:
        p = r.data()
        risk = p.get("stockout_risk")
        if risk == "out_of_stock":
            alerts.append(
                {
                    "id": f"oos-{p['sku']}",
                    "severity": "high",
                    "tab": "products",
                    "title": f"Pause ads on {p['name']} ({p['sku']}) — out of stock",
                    "detail": "Inventory is 0. Sending cold ad traffic here wastes spend.",
                }
            )
        elif risk == "low_runway":
            days = p.get("days_of_stock_left")
            alerts.append(
                {
                    "id": f"runway-{p['sku']}",
                    "severity": "medium",
                    "tab": "products",
                    "title": f"Low stock runway on {p['name']} (~{days}d left)",
                    "detail": f"{p.get('inventory_qty')} units left at current 30-day velocity. Reorder or cap ad spend.",
                }
            )
        if p.get("toxic_warning"):
            ret_pct = round(float(p.get("return_rate") or 0.0) * 100)
            alerts.append(
                {
                    "id": f"toxic-{p['sku']}",
                    "severity": "medium",
                    "tab": "products",
                    "title": f"High return rate on {p['name']} ({ret_pct}%)",
                    "detail": "Review product sizing/description or exclude from cold-traffic ads.",
                }
            )

    c_d = cust_recs[0].data() if cust_recs else {}
    overdue_vips = c_d.get("overdue_vips") or 0
    if overdue_vips > 0:
        alerts.append(
            {
                "id": "overdue-vips",
                "severity": "high",
                "tab": "operations",
                "title": f"{overdue_vips} VIP repeat buyers are overdue for reorder",
                "detail": "Export Klaviyo customer profiles CSV and trigger a win-back flow.",
            }
        )
    return alerts[:6]


@app.get("/insights/upgrades")
def get_size_tier_upgrades(
    limit: int = 10,
    store_id: str = Depends(resolve_store_id),
):
    """Detect entry/mini/lower-tier SKUs that graduate buyers into higher-priced SKUs."""
    query = f"""
    MATCH (later:Product)-[f:FOLLOWED_FROM]->(earlier:Product)
    WHERE {STORE_FILTER_P.replace('p.', 'earlier.')}
      AND later.price > earlier.price
      AND (later.category = earlier.category OR earlier.price <= 25.0)
    RETURN
        earlier.sku AS from_sku,
        earlier.name AS from_name,
        earlier.category AS category,
        earlier.price AS from_price,
        later.sku AS to_sku,
        later.name AS to_name,
        later.price AS to_price,
        round(later.price - earlier.price, 2) AS price_lift,
        f.transitions AS transitions,
        f.median_days_between AS median_days
    ORDER BY f.transitions DESC, price_lift DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, limit=limit)
    return [r.data() for r in records]


@app.get("/exports/audit-report")
def export_audit_report(
    format: Literal["html", "json"] = "html",
    store_id: str = Depends(resolve_store_id),
):
    """Generate a client-ready Executive Merchandising & Repeat-Revenue Audit Report."""
    skus = get_gateway_skus(limit=5, sort_by="gateway_score", store_id=store_id)
    bundles = get_bundle_opportunities(min_score=0.2, limit=8, store_id=store_id)
    kits = get_routine_kits(limit=3, store_id=store_id)
    channels = get_channel_roi(store_id=store_id)
    upgrades = get_size_tier_upgrades(limit=5, store_id=store_id)
    opportunity = get_revenue_opportunity(store_id=store_id)
    segments = get_customer_segments(limit=10, store_id=store_id)

    payload = {
        "store_id": store_id,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "opportunity": opportunity,
        "segments": segments.get("summary", {}),
        "top_gateway_skus": skus,
        "missed_bundles": [b for b in bundles if b["insight_type"] == "hidden_cross_order_bundle"][:5],
        "routine_kits": kits,
        "channels": channels,
        "upgrade_paths": upgrades,
    }
    if format == "json":
        return payload

    summary = payload["segments"]
    esc = html_escape
    has_estimated_cogs = any(s.get("cost_estimated", True) for s in skus)
    sku_rows = "".join(
        f"<tr><td>{esc(s['name'])} ({esc(s['sku'])})</td>"
        f"<td>{round(s['first_order_repeat_rate'] * 100)}% ({s.get('first_order_buyers', 0)} buyers · {esc(s.get('sample_confidence', 'low'))})</td>"
        f"<td>₹{s['avg_first_buyer_ltv']:,.2f}</td>"
        f"<td>₹{s.get('smoothed_max_cpa_ltv', s['max_cpa_ltv']):,.2f}</td></tr>"
        for s in skus
    )
    bundle_rows = "".join(
        f"<tr><td>{esc(b['product_a'])} + {esc(b['product_b'])}</td>"
        f"<td>₹{b['suggested_bundle_price']:,.2f}</td>"
        f"<td>₹{b['bundle_margin']:,.2f}</td>"
        f"<td>{b['same_cart_orders']}</td></tr>"
        for b in payload["missed_bundles"]
    )
    channel_rows = "".join(
        f"<tr><td>{esc(c['channel'])}</td><td>{c['customers']}</td>"
        f"<td>{round(c['vip_rate'] * 100)}%</td>"
        f"<td>{c['avg_discount_pct']}%</td><td>₹{c['avg_ltv']:,.2f}</td></tr>"
        for c in channels
    )
    cogs_note = (
        '<p class="muted">Note: Some products did not include unit cost (COGS) in the uploaded file, so margins and Max CPA use an estimated 65% gross margin.</p>'
        if has_estimated_cogs
        else ""
    )
    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Blutrix Store Insights — {esc(store_id)}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #17211d; max-width: 900px; margin: 32px auto; padding: 0 20px; line-height: 1.5; }}
  h1 {{ margin-bottom: 4px; }} .muted {{ color: #5b6963; font-size: 14px; }}
  .kpis {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }}
  .card {{ border: 1px solid #dde4e0; border-radius: 12px; padding: 14px; background: #f9fbfa; }}
  .val {{ font-size: 22px; font-weight: 700; color: #1f5c45; }}
  table {{ width: 100%; border-collapse: collapse; margin: 12px 0 28px; font-size: 14px; }}
  th, td {{ border-bottom: 1px solid #dde4e0; padding: 8px 10px; text-align: left; }}
  th {{ background: #f4f6f5; font-size: 12px; color: #5b6963; }}
  @media print {{ body {{ margin: 0; }} }}
</style>
</head>
<body>
  <h1>Blutrix Store Insights — Audit Report: {esc(store_id)}</h1>
  <p class="muted">Generated {esc(payload['generated_at'][:10])} · {summary.get('total_customers', 0)} customers analyzed</p>
  <div class="kpis">
    <div class="card"><div>Est. Upside</div><div class="val">+₹{opportunity['total_opportunity']:,.2f}</div></div>
    <div class="card"><div>Avg Customer Spend</div><div class="val">₹{summary.get('avg_ltv', 0):,.2f}</div></div>
    <div class="card"><div>VIP Repeat Buyers</div><div class="val">{summary.get('vip_repeat_count', 0)}</div></div>
    <div class="card"><div>High Churn Risk</div><div class="val">{summary.get('high_churn_count', 0)}</div></div>
  </div>
  <h2>1. Top Cold-Ad Entry Products &amp; Safe Max CPA</h2>
  {cogs_note}
  <table><thead><tr><th>Product</th><th>1st-Order Repeat (Sample)</th><th>Avg Buyer LTV</th><th>Smoothed Max CPA</th></tr></thead><tbody>{sku_rows}</tbody></table>
  <h2>2. Top Missed Cross-Order Bundles (12% Off Offer)</h2>
  <table><thead><tr><th>Bundle Pair</th><th>Offer Price</th><th>Net Margin</th><th>Same-Cart Orders</th></tr></thead><tbody>{bundle_rows or '<tr><td colspan="4">No missed bundles detected.</td></tr>'}</tbody></table>
  <h2>3. Acquisition Channel &amp; Promo ROI</h2>
  <table><thead><tr><th>Channel</th><th>Buyers</th><th>VIP Rate</th><th>Avg Discount</th><th>Avg LTV</th></tr></thead><tbody>{channel_rows or '<tr><td colspan="5">No channel attribution data.</td></tr>'}</tbody></table>
</body>
</html>"""
    return HTMLResponse(
        content=html,
        headers={"Content-Disposition": f'inline; filename="audit-report-{store_id}.html"'},
    )


def _to_csv_text(fieldnames: list[str], rows: list[dict]) -> str:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames)
    writer.writeheader()
    writer.writerows(rows)
    return buf.getvalue()


@app.get("/exports/klaviyo")
def export_klaviyo_flows(
    format: Literal["json", "csv"] = "csv",
    store_id: str = Depends(resolve_store_id),
):
    """Export post-purchase email flow triggers (trigger SKU -> next SKU + send delay days)."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P}
    OPTIONAL MATCH (nxt:Product)-[f:FOLLOWED_FROM]->(p)
    WITH p, nxt, f
    ORDER BY f.transitions DESC
    WITH p, collect({{
        next_sku: nxt.sku,
        next_name: nxt.name,
        transitions: f.transitions,
        send_after_days: f.median_days_between,
        downstream_revenue: round(coalesce(f.downstream_revenue, 0.0), 2)
    }})[0] AS top_next
    RETURN
        p.sku AS trigger_sku,
        p.name AS trigger_product,
        p.persona_cluster AS persona_cluster,
        top_next.next_sku AS recommended_next_sku,
        top_next.next_name AS recommended_next_product,
        coalesce(top_next.send_after_days, p.median_reorder_days, 30) AS send_after_days,
        coalesce(top_next.transitions, 0) AS historical_transitions,
        coalesce(top_next.downstream_revenue, 0.0) AS historical_downstream_revenue,
        p.median_reorder_days AS replenishment_days
    ORDER BY historical_transitions DESC
    """
    records, _, _ = driver.execute_query(query, store_id=store_id)
    rows = [r.data() for r in records]
    if format == "json":
        return rows
    fieldnames = [
        "trigger_sku",
        "trigger_product",
        "persona_cluster",
        "recommended_next_sku",
        "recommended_next_product",
        "send_after_days",
        "historical_transitions",
        "historical_downstream_revenue",
        "replenishment_days",
    ]
    return PlainTextResponse(
        content=_to_csv_text(fieldnames, rows),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="klaviyo-flows-{store_id}.csv"'},
    )


@app.get("/exports/klaviyo-profiles")
def export_klaviyo_profiles(
    segment: str | None = None,
    churn_risk: str | None = None,
    format: Literal["json", "csv"] = "csv",
    store_id: str = Depends(resolve_store_id),
):
    """Export per-customer Klaviyo profile properties (next recommended SKU, reorder cadence, churn risk, VIP score)."""
    query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C}
      AND ($segment IS NULL OR c.segment = $segment)
      AND ($churn_risk IS NULL OR c.churn_risk = $churn_risk)
    OPTIONAL MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND p.sku = c.first_order_sku
    OPTIONAL MATCH (nxt:Product)-[f:FOLLOWED_FROM]->(p)
    WITH c, nxt, f
    ORDER BY f.transitions DESC
    WITH c, collect({{
        next_sku: nxt.sku,
        next_name: nxt.name
    }})[0] AS top_next
    RETURN
        c.customer_id AS customer_id,
        c.segment AS segment,
        c.persona_cluster AS buyer_group,
        c.order_count AS order_count,
        c.total_spend AS total_spend,
        c.last_order_date AS last_order_date,
        c.days_since_last_order AS days_since_last_order,
        c.expected_reorder_days AS expected_reorder_days,
        c.churn_risk AS churn_risk,
        round(coalesce(c.future_vip_score, 0.0), 4) AS future_vip_score,
        top_next.next_sku AS recommended_next_sku,
        top_next.next_name AS recommended_next_product
    ORDER BY c.total_spend DESC
    """
    records, _, _ = driver.execute_query(
        query,
        store_id=store_id,
        segment=segment,
        churn_risk=churn_risk,
    )
    rows = [r.data() for r in records]
    if format == "json":
        return rows
    fieldnames = [
        "customer_id",
        "segment",
        "buyer_group",
        "order_count",
        "total_spend",
        "last_order_date",
        "days_since_last_order",
        "expected_reorder_days",
        "churn_risk",
        "future_vip_score",
        "recommended_next_sku",
        "recommended_next_product",
    ]
    return PlainTextResponse(
        content=_to_csv_text(fieldnames, rows),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="klaviyo-profiles-{store_id}.csv"'},
    )


@app.get("/exports/meta-audiences")
def export_meta_audiences(
    persona_id: int | None = None,
    segment: str | None = None,
    format: Literal["json", "csv"] = "csv",
    store_id: str = Depends(resolve_store_id),
):
    """Export customer audience seed lists filtered by persona cluster or repeat segment."""
    query = f"""
    MATCH (c:Customer)
    WHERE {STORE_FILTER_C}
      AND ($persona_id IS NULL OR c.persona_cluster = $persona_id)
      AND ($segment IS NULL OR c.segment = $segment)
    RETURN
        c.customer_id AS customer_id,
        c.persona_cluster AS persona_cluster,
        c.segment AS segment,
        c.order_count AS order_count,
        c.total_spend AS total_spend,
        c.first_order_sku AS first_order_sku,
        c.churn_risk AS churn_risk,
        c.last_order_date AS last_order_date
    ORDER BY c.total_spend DESC
    """
    records, _, _ = driver.execute_query(
        query,
        store_id=store_id,
        persona_id=persona_id,
        segment=segment,
    )
    rows = [r.data() for r in records]
    if format == "json":
        return rows
    fieldnames = [
        "customer_id",
        "persona_cluster",
        "segment",
        "order_count",
        "total_spend",
        "first_order_sku",
        "churn_risk",
        "last_order_date",
    ]
    return PlainTextResponse(
        content=_to_csv_text(fieldnames, rows),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="meta-audience-{store_id}.csv"'},
    )


@app.post("/ingest/parse-excel", dependencies=[Depends(verify_api_key)])
def parse_excel_upload(
    body: ExcelParseBody,
    _user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Convert a base64-encoded .xlsx workbook into CSV text for column mapping & ingestion."""
    try:
        raw = base64.b64decode(body.file_base64)
        csv_text = parse_xlsx_bytes_to_csv_text(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not read Excel workbook: {exc}") from exc
    return {"csv_text": csv_text}


@app.post("/ingest/csv", dependencies=[Depends(verify_api_key)])
async def ingest_orders_csv(
    request: Request,
    store_id: str | None = Query(default=None),
    x_store_id: str | None = Header(default=None),
    mode: Literal["replace", "append"] = Query(default="replace"),
    exclude_non_merchandise: bool = Query(default=True),
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Ingest order line-item CSV in replace or append mode and refresh store analytics."""
    content_type = (request.headers.get("content-type") or "").lower()
    fallback_store = (store_id or (x_store_id if isinstance(x_store_id, str) else None) or "default").strip() or "default"
    column_mapping: dict[str, str] | None = None
    ingest_mode = mode if isinstance(mode, str) else "replace"
    exclude_non_merch = exclude_non_merchandise if isinstance(exclude_non_merchandise, bool) else True
    if "application/json" in content_type:
        payload_json = await request.json()
        body = CsvIngestBody(**payload_json)
        csv_text = body.csv_text
        target_store = body.store_id.strip() or fallback_store
        column_mapping = body.column_mapping
        ingest_mode = body.mode
        exclude_non_merch = body.exclude_non_merchandise
    else:
        raw_bytes = await request.body()
        csv_text = raw_bytes.decode("utf-8")
        target_store = fallback_store

    current_user = user if isinstance(user, dict) else None
    ensure_store_access(accounts_db, target_store, current_user, allow_create=True)

    try:
        rows, parse_stats = parse_orders_csv_text(
            csv_text,
            column_mapping=column_mapping,
            return_stats=True,
            exclude_non_merchandise=exclude_non_merch,
        )
        ingest_result = ingest_store_orders(
            driver,
            rows,
            store_id=target_store,
            mode=ingest_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "status": "ok",
        "store_id": target_store,
        "mode": ingest_result["mode"],
        "rows_ingested": len(rows),
        "skipped_rows": parse_stats["skipped_rows"],
        "excluded_non_merchandise_rows": parse_stats.get("excluded_non_merchandise_rows", 0),
        "non_merchandise_breakdown": parse_stats.get("non_merchandise_breakdown", {}),
        "subscription_rows_detected": parse_stats.get("subscription_rows_detected", 0),
        "applied_mapping": parse_stats["applied_mapping"],
        "merge": ingest_result["merge"],
        "stats": ingest_result["stats"],
    }


@app.post("/pipeline/run-gds", dependencies=[Depends(verify_api_key)])
def trigger_gds_pipeline(store_id: str = Depends(resolve_store_id)):
    """Trigger the Aura GDS batch pipeline when Aura GDS credentials are configured."""
    if not os.environ.get("CLIENT_ID") or not os.environ.get("CLIENT_SECRET"):
        raise HTTPException(
            status_code=400,
            detail="Aura GDS credentials (CLIENT_ID, CLIENT_SECRET) are not configured.",
        )
    from run_gds import run_gds_pipeline

    result = run_gds_pipeline(store_id=store_id)
    return {"status": "ok", "store_id": store_id, **result}


@app.post("/attribution/events", dependencies=[Depends(verify_api_key)])
def record_attribution_event(
    body: AttributionEventBody,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Record an impression, click, or conversion attributed to a merchandising insight."""
    target_store = body.store_id.strip() or "default"
    current_user = user if isinstance(user, dict) else None
    ensure_store_access(accounts_db, target_store, current_user, allow_create=True)
    event_id = str(uuid.uuid4())
    created_at = datetime.now(timezone.utc).isoformat()
    query = """
    CREATE (e:AttributionEvent {
        event_id: $event_id,
        store_id: $store_id,
        event_type: $event_type,
        source: $source,
        sku: $sku,
        bundle_skus: $bundle_skus,
        revenue: $revenue,
        created_at: $created_at
    })
    RETURN e.event_id AS event_id, e.created_at AS created_at
    """
    records, _, _ = driver.execute_query(
        query,
        event_id=event_id,
        store_id=target_store,
        event_type=body.event_type,
        source=body.source,
        sku=body.sku.upper() if body.sku else None,
        bundle_skus=[s.upper() for s in body.bundle_skus],
        revenue=round(body.revenue, 2),
        created_at=created_at,
    )
    return records[0].data()


@app.get("/attribution/summary")
def get_attribution_summary(store_id: str = Depends(resolve_store_id)):
    """Summarize tracked impressions, clicks, conversions, and attributed revenue."""
    query = """
    MATCH (e:AttributionEvent)
    WHERE coalesce(e.store_id, 'default') = $store_id
    RETURN
        e.source AS source,
        sum(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END) AS impressions,
        sum(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END) AS clicks,
        sum(CASE WHEN e.event_type = 'conversion' THEN 1 ELSE 0 END) AS conversions,
        round(sum(CASE WHEN e.event_type = 'conversion' THEN coalesce(e.revenue, 0.0) ELSE 0.0 END), 2) AS revenue
    ORDER BY revenue DESC, conversions DESC
    """
    records, _, _ = driver.execute_query(query, store_id=store_id)
    by_source = []
    totals = {"impressions": 0, "clicks": 0, "conversions": 0, "revenue": 0.0}
    for r in records:
        row = r.data()
        imp = row["impressions"]
        clk = row["clicks"]
        conv = row["conversions"]
        row["ctr"] = round(clk / imp, 4) if imp > 0 else 0.0
        row["conversion_rate"] = round(conv / clk, 4) if clk > 0 else 0.0
        by_source.append(row)
        totals["impressions"] += imp
        totals["clicks"] += clk
        totals["conversions"] += conv
        totals["revenue"] = round(totals["revenue"] + row["revenue"], 2)

    totals["ctr"] = round(totals["clicks"] / totals["impressions"], 4) if totals["impressions"] > 0 else 0.0
    totals["conversion_rate"] = round(totals["conversions"] / totals["clicks"], 4) if totals["clicks"] > 0 else 0.0
    return {"store_id": store_id, "totals": totals, "by_source": by_source}
