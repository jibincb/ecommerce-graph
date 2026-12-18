"""One-command idempotent migration from local SQLite (accounts.db) to PostgreSQL (DATABASE_URL).

Usage:
    DATABASE_URL="postgresql://..." python3 migrate_sqlite_to_postgres.py
    DATABASE_URL="postgresql://..." python3 migrate_sqlite_to_postgres.py --sqlite accounts.db
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys

from dotenv import load_dotenv

from accounts_db import AccountsDB

load_dotenv()


def migrate_sqlite_to_postgres(sqlite_path: str, database_url: str) -> dict[str, int]:
    if not os.path.exists(sqlite_path):
        raise FileNotFoundError(f"SQLite file not found: {sqlite_path}")
    if not database_url.strip():
        raise ValueError("DATABASE_URL is required (set env var or pass --database-url).")

    src = sqlite3.connect(sqlite_path)
    src.row_factory = sqlite3.Row

    dst = AccountsDB(database_url=database_url)
    dst.init_schema()

    counts = {"users": 0, "stores": 0, "memberships": 0, "audit_log": 0}
    try:
        users = [dict(r) for r in src.execute("SELECT email, name, role, password_hash, token_version, created_at FROM users")]
        stores = [dict(r) for r in src.execute("SELECT store_id, created_at FROM stores")]
        memberships = [dict(r) for r in src.execute("SELECT email, store_id, role, created_at FROM store_memberships")]
        audits = [dict(r) for r in src.execute("SELECT email, action, target, created_at FROM audit_log ORDER BY id ASC")]

        with dst._cursor() as cur:
            for u in users:
                cur.execute(
                    dst._q(
                        "INSERT INTO users (email, name, role, password_hash, token_version, created_at) "
                        "VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (email) DO NOTHING"
                    ),
                    (
                        u["email"],
                        u["name"],
                        u["role"],
                        u["password_hash"],
                        int(u.get("token_version") or 1),
                        u["created_at"],
                    ),
                )
                counts["users"] += cur.rowcount or 0

            for s in stores:
                cur.execute(
                    dst._q(
                        "INSERT INTO stores (store_id, created_at) VALUES (%s, %s) "
                        "ON CONFLICT (store_id) DO NOTHING"
                    ),
                    (s["store_id"], s["created_at"]),
                )
                counts["stores"] += cur.rowcount or 0

            for m in memberships:
                cur.execute(
                    dst._q(
                        "INSERT INTO store_memberships (email, store_id, role, created_at) "
                        "VALUES (%s, %s, %s, %s) ON CONFLICT (email, store_id) DO NOTHING"
                    ),
                    (m["email"], m["store_id"], m["role"], m["created_at"]),
                )
                counts["memberships"] += cur.rowcount or 0

            for a in audits:
                cur.execute(
                    dst._q(
                        "INSERT INTO audit_log (email, action, target, created_at) "
                        "VALUES (%s, %s, %s, %s)"
                    ),
                    (a["email"], a["action"], a["target"], a["created_at"]),
                )
                counts["audit_log"] += cur.rowcount or 0
    finally:
        src.close()
        dst.close()

    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate Blutrix accounts from SQLite to PostgreSQL.")
    parser.add_argument(
        "--sqlite",
        default=os.environ.get("ACCOUNTS_DB_PATH", "accounts.db"),
        help="Path to source SQLite file (default: ACCOUNTS_DB_PATH or accounts.db)",
    )
    parser.add_argument(
        "--database-url",
        default=os.environ.get("DATABASE_URL", ""),
        help="Target PostgreSQL connection string (default: DATABASE_URL env var)",
    )
    args = parser.parse_args()

    try:
        counts = migrate_sqlite_to_postgres(args.sqlite, args.database_url)
    except Exception as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1

    print(
        f"Migration complete: {counts['users']} users, {counts['stores']} stores, "
        f"{counts['memberships']} memberships, {counts['audit_log']} audit events copied."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
