"""Relational accounts & store-ACL storage (PostgreSQL in production, SQLite fallback locally)."""

from __future__ import annotations

import hashlib
import logging
import os
import secrets
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

logger = logging.getLogger("blutrix.accounts_db")


def _normalize_pg_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql://" + url[len("postgres://") :]
    return url


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class AccountsDB:
    """Stores users, credentials, stores, memberships, and audit logs in Postgres or SQLite."""

    def __init__(self, database_url: str | None = None, sqlite_path: str | None = None):
        raw_url = (database_url or "").strip()
        if raw_url:
            self.backend = "postgresql"
            self.database_url = _normalize_pg_url(raw_url)
            self.sqlite_path = None
            from psycopg_pool import ConnectionPool

            self._pool = ConnectionPool(
                conninfo=self.database_url,
                min_size=1,
                max_size=int(os.environ.get("PG_POOL_MAX", "10")),
                kwargs={"prepare_threshold": None},
                open=True,
            )
            self._sqlite_lock = None
            self._sqlite_conn = None
        else:
            self.backend = "sqlite"
            self.database_url = None
            self.sqlite_path = sqlite_path or os.environ.get("ACCOUNTS_DB_PATH", "accounts.db")
            self._pool = None
            self._sqlite_lock = threading.RLock()
            self._sqlite_conn = sqlite3.connect(self.sqlite_path, check_same_thread=False)
            self._sqlite_conn.row_factory = sqlite3.Row
            self._sqlite_conn.execute("PRAGMA foreign_keys = ON")

    @classmethod
    def from_env(cls) -> "AccountsDB":
        return cls(
            database_url=os.environ.get("DATABASE_URL"),
            sqlite_path=os.environ.get("ACCOUNTS_DB_PATH", "accounts.db"),
        )

    def _q(self, sql: str) -> str:
        """Convert `%s` placeholders to `?` when running on SQLite."""
        return sql if self.backend == "postgresql" else sql.replace("%s", "?")

    @contextmanager
    def _cursor(self) -> Iterator[Any]:
        if self.backend == "postgresql":
            from psycopg.rows import dict_row

            with self._pool.connection() as conn:
                with conn.cursor(row_factory=dict_row) as cur:
                    try:
                        yield cur
                        conn.commit()
                    except Exception:
                        conn.rollback()
                        raise
        else:
            assert self._sqlite_lock is not None and self._sqlite_conn is not None
            with self._sqlite_lock:
                cur = self._sqlite_conn.cursor()
                try:
                    yield cur
                    self._sqlite_conn.commit()
                except Exception:
                    self._sqlite_conn.rollback()
                    raise
                finally:
                    cur.close()

    def _fetchone(self, cur: Any) -> dict[str, Any] | None:
        row = cur.fetchone()
        if row is None:
            return None
        return dict(row)

    def _fetchall(self, cur: Any) -> list[dict[str, Any]]:
        return [dict(r) for r in cur.fetchall()]

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()
        if self._sqlite_conn is not None:
            self._sqlite_conn.close()

    def ping(self) -> bool:
        with self._cursor() as cur:
            cur.execute("SELECT 1 AS ok")
            row = self._fetchone(cur)
            return bool(row)

    def init_schema(self) -> None:
        id_col = "SERIAL PRIMARY KEY" if self.backend == "postgresql" else "INTEGER PRIMARY KEY AUTOINCREMENT"
        statements = [
            """
            CREATE TABLE IF NOT EXISTS users (
                email TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'merchant',
                password_hash TEXT NOT NULL,
                token_version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS stores (
                store_id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS store_memberships (
                email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
                store_id TEXT NOT NULL REFERENCES stores(store_id) ON DELETE CASCADE ON UPDATE CASCADE,
                role TEXT NOT NULL DEFAULT 'owner',
                created_at TEXT NOT NULL,
                PRIMARY KEY (email, store_id)
            )
            """,
            f"""
            CREATE TABLE IF NOT EXISTS audit_log (
                id {id_col},
                email TEXT,
                action TEXT NOT NULL,
                target TEXT,
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                token_hash TEXT PRIMARY KEY,
                email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
                expires_at TEXT NOT NULL,
                used_at TEXT,
                created_at TEXT NOT NULL
            )
            """,
            "CREATE INDEX IF NOT EXISTS idx_memberships_store ON store_memberships(store_id)",
            "CREATE INDEX IF NOT EXISTS idx_audit_email ON audit_log(email)",
            "CREATE INDEX IF NOT EXISTS idx_reset_tokens_email ON password_reset_tokens(email)",
        ]
        with self._cursor() as cur:
            for stmt in statements:
                cur.execute(stmt)

    # ── Users ───────────────────────────────────────────────────────────────

    def get_user(self, email: str) -> dict[str, Any] | None:
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "SELECT email, name, role, password_hash, token_version, created_at "
                    "FROM users WHERE email = %s"
                ),
                (email.strip().lower(),),
            )
            return self._fetchone(cur)

    def count_users(self) -> int:
        with self._cursor() as cur:
            cur.execute("SELECT COUNT(*) AS cnt FROM users")
            row = self._fetchone(cur)
            return int(row["cnt"]) if row else 0

    def create_user(
        self,
        email: str,
        name: str,
        role: str,
        password_hash: str,
        created_at: str | None = None,
    ) -> dict[str, Any]:
        ts = created_at or _now_iso()
        em = email.strip().lower()
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "INSERT INTO users (email, name, role, password_hash, token_version, created_at) "
                    "VALUES (%s, %s, %s, %s, 1, %s)"
                ),
                (em, name, role, password_hash, ts),
            )
        return {
            "email": em,
            "name": name,
            "role": role,
            "token_version": 1,
            "created_at": ts,
        }

    def update_user(
        self,
        email: str,
        name: str | None = None,
        password_hash: str | None = None,
        bump_token_version: bool = False,
    ) -> dict[str, Any] | None:
        em = email.strip().lower()
        current = self.get_user(em)
        if not current:
            return None
        next_name = name if name is not None else current["name"]
        next_pw = password_hash if password_hash is not None else current["password_hash"]
        next_tv = int(current["token_version"]) + (1 if bump_token_version else 0)
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "UPDATE users SET name = %s, password_hash = %s, token_version = %s "
                    "WHERE email = %s"
                ),
                (next_name, next_pw, next_tv, em),
            )
        return {
            "email": em,
            "name": next_name,
            "role": current["role"],
            "token_version": next_tv,
        }

    def delete_user(self, email: str) -> None:
        with self._cursor() as cur:
            cur.execute(self._q("DELETE FROM users WHERE email = %s"), (email.strip().lower(),))

    # ── Stores & Memberships ────────────────────────────────────────────────

    def get_user_stores(self, email: str) -> list[str]:
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "SELECT store_id FROM store_memberships WHERE email = %s ORDER BY store_id ASC"
                ),
                (email.strip().lower(),),
            )
            return [r["store_id"] for r in self._fetchall(cur)]

    def get_all_stores(self) -> list[str]:
        with self._cursor() as cur:
            cur.execute("SELECT store_id FROM stores ORDER BY store_id ASC")
            return [r["store_id"] for r in self._fetchall(cur)]

    def store_exists(self, store_id: str) -> bool:
        with self._cursor() as cur:
            cur.execute(self._q("SELECT 1 AS ok FROM stores WHERE store_id = %s"), (store_id,))
            return self._fetchone(cur) is not None

    def store_has_owner(self, store_id: str) -> bool:
        with self._cursor() as cur:
            cur.execute(
                self._q("SELECT COUNT(*) AS cnt FROM store_memberships WHERE store_id = %s"),
                (store_id,),
            )
            row = self._fetchone(cur)
            return bool(row and int(row["cnt"]) > 0)

    def user_has_store_access(self, email: str, store_id: str) -> bool:
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "SELECT 1 AS ok FROM store_memberships WHERE email = %s AND store_id = %s"
                ),
                (email.strip().lower(), store_id),
            )
            return self._fetchone(cur) is not None

    def create_store_for_user(
        self,
        store_id: str,
        email: str | None = None,
        role: str = "owner",
    ) -> None:
        ts = _now_iso()
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "INSERT INTO stores (store_id, created_at) VALUES (%s, %s) "
                    "ON CONFLICT (store_id) DO NOTHING"
                ),
                (store_id, ts),
            )
            if email:
                cur.execute(
                    self._q(
                        "INSERT INTO store_memberships (email, store_id, role, created_at) "
                        "VALUES (%s, %s, %s, %s) "
                        "ON CONFLICT (email, store_id) DO UPDATE SET role = EXCLUDED.role"
                    ),
                    (email.strip().lower(), store_id, role, ts),
                )

    def share_store(self, store_id: str, email: str, role: str = "viewer") -> None:
        self.create_store_for_user(store_id=store_id, email=email, role=role)

    def rename_store(self, old_store_id: str, new_store_id: str) -> None:
        with self._cursor() as cur:
            cur.execute(
                self._q("UPDATE stores SET store_id = %s WHERE store_id = %s"),
                (new_store_id, old_store_id),
            )

    def delete_store(self, store_id: str) -> None:
        with self._cursor() as cur:
            cur.execute(self._q("DELETE FROM stores WHERE store_id = %s"), (store_id,))

    def get_solo_owned_stores(self, email: str) -> list[str]:
        em = email.strip().lower()
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    """
                    SELECT m1.store_id
                    FROM store_memberships m1
                    WHERE m1.email = %s
                      AND NOT EXISTS (
                          SELECT 1 FROM store_memberships m2
                          WHERE m2.store_id = m1.store_id AND m2.email <> %s
                      )
                    ORDER BY m1.store_id ASC
                    """
                ),
                (em, em),
            )
            return [r["store_id"] for r in self._fetchall(cur)]

    # ── Password Reset Tokens ───────────────────────────────────────────────

    @staticmethod
    def _hash_reset_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()

    def create_password_reset_token(self, email: str, ttl_minutes: int = 30) -> str:
        em = email.strip().lower()
        now = datetime.now(timezone.utc)
        expires_at = (now + timedelta(minutes=ttl_minutes)).isoformat()
        raw_token = secrets.token_urlsafe(32)
        token_hash = self._hash_reset_token(raw_token)
        with self._cursor() as cur:
            cur.execute(
                self._q("DELETE FROM password_reset_tokens WHERE email = %s AND used_at IS NULL"),
                (em,),
            )
            cur.execute(
                self._q(
                    "INSERT INTO password_reset_tokens (token_hash, email, expires_at, used_at, created_at) "
                    "VALUES (%s, %s, %s, NULL, %s)"
                ),
                (token_hash, em, expires_at, now.isoformat()),
            )
        return raw_token

    def verify_password_reset_token(self, raw_token: str) -> str | None:
        if not raw_token or not raw_token.strip():
            return None
        token_hash = self._hash_reset_token(raw_token)
        with self._cursor() as cur:
            cur.execute(
                self._q(
                    "SELECT email, expires_at, used_at FROM password_reset_tokens "
                    "WHERE token_hash = %s"
                ),
                (token_hash,),
            )
            row = self._fetchone(cur)
        if not row or row.get("used_at") is not None:
            return None
        try:
            exp = datetime.fromisoformat(row["expires_at"])
        except ValueError:
            return None
        if exp <= datetime.now(timezone.utc):
            return None
        return row["email"]

    def mark_password_reset_token_used(self, raw_token: str) -> None:
        token_hash = self._hash_reset_token(raw_token)
        with self._cursor() as cur:
            cur.execute(
                self._q("UPDATE password_reset_tokens SET used_at = %s WHERE token_hash = %s"),
                (_now_iso(), token_hash),
            )

    # ── Audit Log ───────────────────────────────────────────────────────────

    def log_event(self, email: str | None, action: str, target: str | None = None) -> None:
        try:
            with self._cursor() as cur:
                cur.execute(
                    self._q(
                        "INSERT INTO audit_log (email, action, target, created_at) "
                        "VALUES (%s, %s, %s, %s)"
                    ),
                    (email.strip().lower() if email else None, action, target, _now_iso()),
                )
        except Exception as exc:
            logger.warning("Failed to write audit_log event %s: %s", action, exc)

    # ── One-Time Neo4j -> SQL Migration ─────────────────────────────────────

    def migrate_from_neo4j(self, driver: Any) -> dict[str, int]:
        """Idempotently copy legacy User/Store/CAN_ACCESS nodes from Neo4j if accounts DB is empty."""
        if self.count_users() > 0:
            return {"users": 0, "stores": 0, "memberships": 0}

        try:
            user_recs, _, _ = driver.execute_query(
                "MATCH (u:User) RETURN u.email AS email, u.name AS name, "
                "coalesce(u.role, 'merchant') AS role, u.password_hash AS pw_hash, "
                "u.created_at AS created_at"
            )
            store_recs, _, _ = driver.execute_query(
                "MATCH (s:Store) RETURN s.store_id AS store_id"
            )
            acl_recs, _, _ = driver.execute_query(
                "MATCH (u:User)-[r:CAN_ACCESS]->(s:Store) "
                "RETURN u.email AS email, s.store_id AS store_id, coalesce(r.role, 'owner') AS role"
            )
        except Exception as exc:
            logger.warning("Skipping Neo4j account migration: %s", exc)
            return {"users": 0, "stores": 0, "memberships": 0}

        migrated_users = 0
        for rec in user_recs:
            d = rec.data()
            if not d.get("email") or not d.get("pw_hash"):
                continue
            if not self.get_user(d["email"]):
                self.create_user(
                    email=d["email"],
                    name=d.get("name") or d["email"].split("@")[0],
                    role=d.get("role") or "merchant",
                    password_hash=d["pw_hash"],
                    created_at=d.get("created_at") or _now_iso(),
                )
                migrated_users += 1

        migrated_stores = 0
        for rec in store_recs:
            sid = rec.data().get("store_id")
            if sid and not self.store_exists(sid):
                self.create_store_for_user(store_id=sid, email=None)
                migrated_stores += 1

        migrated_acls = 0
        for rec in acl_recs:
            d = rec.data()
            em, sid = d.get("email"), d.get("store_id")
            if em and sid and self.get_user(em):
                self.create_store_for_user(store_id=sid, email=em, role=d.get("role") or "owner")
                migrated_acls += 1

        if migrated_users or migrated_stores or migrated_acls:
            logger.info(
                "Migrated %d users, %d stores, %d memberships from Neo4j to %s",
                migrated_users,
                migrated_stores,
                migrated_acls,
                self.backend,
            )
        return {
            "users": migrated_users,
            "stores": migrated_stores,
            "memberships": migrated_acls,
        }
