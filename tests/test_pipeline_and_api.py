import asyncio
import json
import unittest
from datetime import date
from unittest.mock import MagicMock

from fastapi import HTTPException

import graph_pipeline as gp
import main
import seed_and_load


SAMPLE_CSV = """order_id,customer_id,order_date,sku,product_name,category,price,unit_cost,qty
ORD-1,C-1,2026-01-01,CLN-01,Vitamin C Gel Cleanser,Skincare,20.0,6.0,1
ORD-2,C-1,2026-01-21,SRM-02,Niacinamide 10% Serum,Skincare,34.0,10.0,1
ORD-3,C-1,2026-02-15,CLN-01,Vitamin C Gel Cleanser,Skincare,20.0,6.0,1
ORD-4,C-2,2026-01-05,CLN-01,Vitamin C Gel Cleanser,Skincare,20.0,6.0,1
ORD-5,C-2,2026-01-30,SRM-02,Niacinamide 10% Serum,Skincare,34.0,10.0,1
ORD-6,C-3,2026-02-20,SHP-01,Rosemary Scalp Shampoo,Haircare,22.0,7.0,1
"""


class FakeRecord:
    def __init__(self, payload: dict):
        self._payload = payload

    def data(self) -> dict:
        return dict(self._payload)

    def __getitem__(self, key: str):
        return self._payload[key]


class FakeRequest:
    def __init__(self, body_bytes: bytes, content_type: str):
        self._body = body_bytes
        self.headers = {"content-type": content_type}

    async def body(self) -> bytes:
        return self._body

    async def json(self):
        return json.loads(self._body.decode("utf-8"))


class TestGraphPipeline(unittest.TestCase):
    def test_parse_csv_validates_columns_and_estimates_missing_cost(self):
        with self.assertRaises(ValueError):
            gp.parse_orders_csv_text("order_id,sku\n1,A\n")

        no_cost_csv = (
            "order_id,customer_id,order_date,sku,product_name,category,price,qty\n"
            "ORD-1,C-1,2026-01-01,cln-01,Cleanser,Skincare,20.0,2\n"
        )
        rows = gp.parse_orders_csv_text(no_cost_csv)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["sku"], "CLN-01")
        self.assertTrue(rows[0]["cost_estimated"])
        self.assertEqual(rows[0]["cost"], 7.0)

    def test_shopify_and_kaggle_and_xlsx_ingestion(self):
        import base64
        from pathlib import Path

        # 1. Generated Shopify .xlsx roundtrip
        xlsx_bytes = Path("sample_shopify_orders.xlsx").read_bytes()
        excel_res = main.parse_excel_upload(
            main.ExcelParseBody(file_base64=base64.b64encode(xlsx_bytes).decode("ascii"))
        )
        rows, stats = gp.parse_orders_csv_text(excel_res["csv_text"], return_stats=True)
        self.assertEqual(stats["skipped_rows"], 2)
        self.assertEqual(len(rows), 257)
        self.assertIn(rows[0]["sku"], {"SHP-01", "CLN-01", "LIP-01"})
        self.assertGreater(rows[0]["price"], 0.0)

        # 2. Kaggle UCI Online Retail style columns with $ / date formats
        kaggle_csv = (
            "InvoiceNo,StockCode,Description,Quantity,InvoiceDate,UnitPrice,CustomerID,Country\n"
            "536365,85123A,WHITE HANGING HEART T-LIGHT HOLDER,6,12/1/2025 8:26,$2.55,17850,United Kingdom\n"
            "C536366,85123A,WHITE HANGING HEART T-LIGHT HOLDER,-1,12/1/2025 8:30,$2.55,17850,United Kingdom\n"
        )
        k_rows, k_stats = gp.parse_orders_csv_text(kaggle_csv, return_stats=True)
        self.assertEqual(len(k_rows), 1)
        self.assertEqual(k_stats["skipped_rows"], 1)
        self.assertEqual(k_rows[0]["order_date"], "2025-12-01")
        self.assertEqual(k_rows[0]["price"], 2.55)
        self.assertEqual(k_rows[0]["customer_id"], "17850")

        # 3. Kaggle Shopify ML & EDA schema (no product_name, uses product_id/product_price/is_returned/profit)
        kaggle_shopify_csv = (
            "order_id,order_date,customer_id,product_id,product_category,product_price,"
            "discount_percent,quantity,customer_country,traffic_source,payment_method,"
            "shipping_cost,rating,is_returned,discounted_price,revenue,profit\n"
            "O-101,2025-02-01,C-900,PROD-11,Skincare,40.0,10,2,US,Ads,Card,5.0,5,0,36.0,80.0,30.0\n"
            "O-102,2025-02-15,C-900,PROD-22,Haircare,25.0,0,1,US,Organic,Card,0.0,4,1,25.0,25.0,10.0\n"
        )
        ks_rows, ks_stats = gp.parse_orders_csv_text(kaggle_shopify_csv, return_stats=True)
        self.assertEqual(len(ks_rows), 2)
        self.assertEqual(ks_stats["skipped_rows"], 0)
        self.assertEqual(ks_rows[0]["sku"], "PROD-11")
        self.assertEqual(ks_rows[0]["product_name"], "Skincare (PROD-11)")
        self.assertEqual(ks_rows[0]["price"], 40.0)
        self.assertEqual(ks_rows[0]["traffic_source"], "Ads")
        self.assertFalse(ks_rows[0]["cost_estimated"])
        self.assertEqual(ks_rows[0]["cost"], 25.0)
        self.assertTrue(ks_rows[1]["is_returned"])

        ks_enriched = gp.compute_local_graph_analytics(gp.build_graph_payload(ks_rows))
        self.assertEqual(ks_enriched["products"]["PROD-22"]["return_rate"], 1.0)
        self.assertTrue(ks_enriched["products"]["PROD-22"]["toxic_warning"])
        self.assertEqual(len(ks_enriched["returned_by"]), 1)

    def test_build_graph_payload_and_local_analytics(self):
        rows = gp.parse_orders_csv_text(SAMPLE_CSV)
        payload = gp.build_graph_payload(
            rows,
            store_id="acme",
            reference_date=date(2026, 4, 15),
        )
        enriched = gp.compute_local_graph_analytics(payload)

        cln = enriched["products"]["CLN-01"]
        srm = enriched["products"]["SRM-02"]
        self.assertEqual(cln["store_id"], "acme")
        self.assertEqual(cln["margin"], 14.0)
        self.assertEqual(cln["first_order_buyers"], 2)
        self.assertEqual(cln["first_order_repeat_buyers"], 2)
        self.assertEqual(cln["first_order_repeat_rate"], 1.0)
        self.assertGreater(cln["gateway_score"], srm["gateway_score"])

        # Same-SKU reorder tracking (C-1 ordered CLN-01 on 2026-01-01, SRM-02 on 01-21, CLN-01 on 02-15)
        self.assertEqual(len(enriched["followed_from"]), 2)
        ff_map = {(f["later"], f["earlier"]): f for f in enriched["followed_from"]}
        self.assertEqual(ff_map[("SRM-02", "CLN-01")]["transitions"], 2)
        self.assertEqual(ff_map[("SRM-02", "CLN-01")]["first_order_transitions"], 2)
        self.assertEqual(ff_map[("SRM-02", "CLN-01")]["median_days_between"], 22.5)
        self.assertEqual(ff_map[("SRM-02", "CLN-01")]["downstream_revenue"], 68.0)

        # Customer segments and churn risk
        c1 = enriched["customers"]["C-1"]
        c2 = enriched["customers"]["C-2"]
        c3 = enriched["customers"]["C-3"]
        self.assertEqual(c1["segment"], "vip_repeat")
        self.assertEqual(c2["segment"], "repeat")
        self.assertEqual(c3["segment"], "one_and_done")
        self.assertEqual(c1["churn_risk"], "high")
        self.assertEqual(c2["churn_risk"], "high")

        # Node similarity bundle between CLN-01 and SRM-02
        pairs = {(e["a"], e["b"]): e["score"] for e in enriched["similar_bundles"]}
        self.assertIn(("CLN-01", "SRM-02"), pairs)
        self.assertEqual(pairs[("CLN-01", "SRM-02")], 1.0)

    def test_generated_sample_csv_pipeline_runs_end_to_end(self):
        import tempfile

        with tempfile.NamedTemporaryFile(suffix=".csv") as tmp:
            seed_and_load.generate_sample_csv(tmp.name)
            with open(tmp.name) as f:
                rows = gp.parse_orders_csv_text(f.read())
        enriched = gp.compute_local_graph_analytics(gp.build_graph_payload(rows))
        self.assertEqual(len(enriched["products"]), 14)
        self.assertEqual(len(enriched["customers"]), 180)
        self.assertGreater(len(enriched["reorders"]), 0)
        self.assertGreater(len(enriched["similar_bundles"]), 0)


class TestApiEndpoints(unittest.TestCase):
    def setUp(self):
        import os
        import tempfile
        import auth
        from accounts_db import AccountsDB

        self.orig_driver = main.driver
        self.orig_accounts_db = main.accounts_db
        self.mock_driver = MagicMock()
        main.driver = self.mock_driver
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.accounts_db = AccountsDB(sqlite_path=os.path.join(self._tmp_dir.name, "test_accounts.db"))
        self.accounts_db.init_schema()
        self.accounts_db.create_user(
            "founder@brand.com", "Founder", "merchant", auth.hash_password("strong-pass-123")
        )
        main.accounts_db = self.accounts_db

    def tearDown(self):
        main.driver = self.orig_driver
        main.accounts_db = self.orig_accounts_db
        self.accounts_db.close()
        self._tmp_dir.cleanup()

    def test_api_key_verification(self):
        import os

        orig = os.environ.get("API_KEY")
        try:
            os.environ["API_KEY"] = "secret-123"
            main.verify_api_key("secret-123")
            with self.assertRaises(HTTPException) as ctx:
                main.verify_api_key("wrong")
            self.assertEqual(ctx.exception.status_code, 401)
        finally:
            if orig is None:
                os.environ.pop("API_KEY", None)
            else:
                os.environ["API_KEY"] = orig

    def test_routine_kits_and_csv_exports(self):
        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord(
                    {
                        "persona_id": 0,
                        "sku": "CLN-01",
                        "name": "Cleanser",
                        "category": "Skincare",
                        "price": 18.0,
                        "cost": 5.4,
                        "gateway_score": 0.4,
                        "avg_cluster_sim": 0.6,
                    }
                ),
                FakeRecord(
                    {
                        "persona_id": 0,
                        "sku": "SRM-02",
                        "name": "Serum",
                        "category": "Skincare",
                        "price": 34.0,
                        "cost": 9.8,
                        "gateway_score": 0.2,
                        "avg_cluster_sim": 0.6,
                    }
                ),
                FakeRecord(
                    {
                        "persona_id": 0,
                        "sku": "MOI-03",
                        "name": "Cream",
                        "category": "Skincare",
                        "price": 38.0,
                        "cost": 11.4,
                        "gateway_score": 0.15,
                        "avg_cluster_sim": 0.6,
                    }
                ),
            ],
            None,
            None,
        )
        kits = main.get_routine_kits(discount_pct=0.15, limit=5, store_id="default")
        self.assertEqual(len(kits), 1)
        self.assertEqual(kits[0]["combined_price"], 90.0)
        self.assertEqual(kits[0]["suggested_kit_price"], 76.5)
        self.assertEqual(kits[0]["kit_margin"], 49.9)

        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord(
                    {
                        "trigger_sku": "CLN-01",
                        "trigger_product": "Cleanser",
                        "persona_cluster": 0,
                        "recommended_next_sku": "SRM-02",
                        "recommended_next_product": "Serum",
                        "send_after_days": 24,
                        "historical_transitions": 30,
                        "historical_downstream_revenue": 1020.0,
                        "replenishment_days": 31,
                    }
                )
            ],
            None,
            None,
        )
        resp = main.export_klaviyo_flows(format="csv", store_id="store-a")
        self.assertEqual(resp.media_type, "text/csv")
        self.assertIn("trigger_sku,trigger_product", resp.body.decode("utf-8"))
        self.assertIn("CLN-01,Cleanser,0,SRM-02", resp.body.decode("utf-8"))

    def test_ingest_csv_endpoint_with_json_and_raw_csv(self):
        self.mock_driver.execute_query.return_value = ([], None, None)
        test_user = {"sub": "founder@brand.com", "role": "merchant"}

        req_raw = FakeRequest(SAMPLE_CSV.encode("utf-8"), "text/csv")
        with self.assertRaises(HTTPException) as unauth_ctx:
            asyncio.run(main.ingest_orders_csv(req_raw, store_id="brand-x"))
        self.assertEqual(unauth_ctx.exception.status_code, 401)

        res = asyncio.run(main.ingest_orders_csv(req_raw, store_id="brand-x", user=test_user))
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["store_id"], "brand-x")
        self.assertEqual(res["rows_ingested"], 6)
        self.assertEqual(res["stats"]["products"], 3)
        self.assertEqual(res["stats"]["customers"], 3)

        req_json = FakeRequest(
            json.dumps({"csv_text": SAMPLE_CSV, "store_id": "brand-y"}).encode("utf-8"),
            "application/json",
        )
        res2 = asyncio.run(main.ingest_orders_csv(req_json, store_id="default", user=test_user))
        self.assertEqual(res2["store_id"], "brand-y")
        self.assertEqual(res2["mode"], "replace")

    def test_append_mode_merges_orders_deduplicates_and_connects_cross_upload_journeys(self):
        existing_ledger = [
            {
                "order_id": "ORD-1",
                "customer_id": "C-1",
                "order_date": "2026-01-01",
                "sku": "CLN-01",
                "product_name": "Vitamin C Gel Cleanser",
                "category": "Skincare",
                "price": 18.0,
                "cost": 5.4,
                "cost_estimated": False,
                "qty": 1,
            }
        ]
        # Second upload adds ORD-2 for C-1 plus overlaps ORD-1 (should deduplicate cleanly)
        month_two_csv = (
            "order_id,customer_id,order_date,sku,product_name,category,price,qty\n"
            "ORD-1,C-1,2026-01-01,CLN-01,Vitamin C Gel Cleanser,Skincare,18.0,1\n"
            "ORD-2,C-1,2026-01-25,SRM-02,Niacinamide 10% Serum,Skincare,34.0,1\n"
        )

        def fake_exec(query, **kwargs):
            if "MATCH (o:OrderLine)" in query:
                return ([FakeRecord(r) for r in existing_ledger], None, None)
            return ([], None, None)

        test_user = {"sub": "founder@brand.com", "role": "merchant"}
        self.mock_driver.execute_query.side_effect = fake_exec
        req_append = FakeRequest(
            json.dumps({"csv_text": month_two_csv, "store_id": "default", "mode": "append"}).encode("utf-8"),
            "application/json",
        )
        res = asyncio.run(main.ingest_orders_csv(req_append, store_id="default", user=test_user))
        self.assertEqual(res["mode"], "append")
        self.assertEqual(res["merge"]["added_rows"], 1)
        self.assertEqual(res["merge"]["updated_rows"], 1)
        self.assertEqual(res["merge"]["total_rows"], 2)
        self.assertEqual(res["stats"]["products"], 2)
        self.assertEqual(res["stats"]["repeat_transitions"], 1)

        # Legacy store without OrderLine ledger should raise clear 400 error on append
        def legacy_exec(query, **kwargs):
            if "MATCH (o:OrderLine)" in query:
                return ([], None, None)
            if "MATCH (p:Product)" in query:
                return ([FakeRecord({"cnt": 5})], None, None)
            return ([], None, None)

        self.mock_driver.execute_query.side_effect = legacy_exec
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(main.ingest_orders_csv(req_append, store_id="default", user=test_user))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_attribution_summary_computes_ctr_and_conversion_rate(self):
        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord(
                    {
                        "source": "gateway_ad",
                        "impressions": 100,
                        "clicks": 25,
                        "conversions": 5,
                        "revenue": 250.0,
                    }
                )
            ],
            None,
            None,
        )
        summary = main.get_attribution_summary(store_id="default")
        self.assertEqual(summary["totals"]["ctr"], 0.25)
        self.assertEqual(summary["totals"]["conversion_rate"], 0.2)
        self.assertEqual(summary["totals"]["revenue"], 250.0)

    def test_sample_orders_bridge_channels_future_vips_and_journeys_api(self):
        with open("sample_orders.csv") as f:
            rows = gp.parse_orders_csv_text(f.read())
        enriched = gp.compute_local_graph_analytics(gp.build_graph_payload(rows))
        self.assertGreater(len(enriched["channels"]), 1)
        self.assertTrue(any(p["is_bridge_sku"] for p in enriched["products"].values()))
        self.assertTrue(any(p["toxic_warning"] for p in enriched["products"].values()))
        one_timers = [c for c in enriched["customers"].values() if c["segment"] == "one_and_done"]
        self.assertTrue(any(c["future_vip_score"] > 0 for c in one_timers))

        def journey_exec(query, **kwargs):
            if "OPTIONAL MATCH (nxt:Product)" in query:
                return (
                    [
                        FakeRecord(
                            {
                                "sku": "CLN-01",
                                "name": "Vitamin C Gel Cleanser",
                                "category": "Skincare",
                                "price": 18.0,
                                "persona_cluster": 0,
                                "gateway_score": 0.41,
                                "bridge_score": 0.12,
                                "is_bridge_sku": True,
                                "next_links": [
                                    {
                                        "sku": "SRM-02",
                                        "name": "Niacinamide 10% Serum",
                                        "category": "Skincare",
                                        "price": 34.0,
                                        "persona_cluster": 0,
                                        "transitions": 12,
                                        "median_days": 24.0,
                                    }
                                ],
                                "bundle_links": [],
                            }
                        )
                    ],
                    None,
                    None,
                )
            if "MATCH (o:OrderLine)" in query:
                return (
                    [
                        FakeRecord({"cid": "C1", "odate": "2026-01-01", "oid": "O1", "sku": "CLN-01", "name": "Cleanser"}),
                        FakeRecord({"cid": "C1", "odate": "2026-01-20", "oid": "O2", "sku": "SRM-02", "name": "Serum"}),
                        FakeRecord({"cid": "C1", "odate": "2026-02-15", "oid": "O3", "sku": "MOI-03", "name": "Cream"}),
                    ],
                    None,
                    None,
                )
            return ([], None, None)

        self.mock_driver.execute_query.side_effect = journey_exec
        j = main.get_sku_journeys("CLN-01", store_id="default")
        self.assertEqual(j["starters"], 1)
        self.assertEqual(j["repeat_buyers"], 1)
        self.assertEqual([s["sku"] for s in j["paths"][0]["steps"]], ["CLN-01", "SRM-02", "MOI-03"])

    def test_opportunity_estimator(self):
        self.mock_driver.execute_query.side_effect = [
            ([FakeRecord({"one_and_done": 40, "high_churn": 20, "avg_aov": 35.0})], None, None),
            ([FakeRecord({"avg_bundle_price": 50.0, "missed_bundles": 3})], None, None),
            ([FakeRecord({"refill_rev": 400.0, "toxic_skus": 1, "out_of_stock_skus": 1, "bridge_skus": 2})], None, None),
        ]
        opp = main.get_revenue_opportunity(store_id="default")
        self.assertEqual(opp["bundle_upside"], 300.0)
        self.assertEqual(opp["winback_upside"], 140.0)
        self.assertEqual(opp["refill_upside"], 100.0)
        self.assertEqual(opp["total_opportunity"], 540.0)
        self.assertEqual(opp["bridge_skus"], 2)

    def test_auth_hashing_tokens_and_store_acl(self):
        import os
        import auth

        pw_hash = auth.hash_password("strong-pass-123")
        self.assertTrue(auth.verify_password("strong-pass-123", pw_hash))
        self.assertFalse(auth.verify_password("wrong", pw_hash))

        token = auth.create_access_token("founder@brand.com", role="merchant", name="Founder")
        decoded = auth.decode_access_token(token)
        self.assertEqual(decoded["sub"], "founder@brand.com")
        self.assertEqual(decoded["role"], "merchant")

        # Tampered token should reject with 401
        with self.assertRaises(HTTPException) as ctx:
            auth.decode_access_token(token + "tamper")
        self.assertEqual(ctx.exception.status_code, 401)

        # Store ACL blocks unauthorized merchant when store already has an owner
        self.accounts_db.create_user("other@brand.com", "Other", "merchant", pw_hash)
        self.accounts_db.create_store_for_user("other-brand", "other@brand.com", "owner")
        with self.assertRaises(HTTPException) as ctx2:
            auth.ensure_store_access(self.accounts_db, "other-brand", decoded, allow_create=False)
        self.assertEqual(ctx2.exception.status_code, 403)

        # Unowned seeded store can be claimed when allow_create=True
        self.accounts_db.create_store_for_user("default", None)
        auth.ensure_store_access(self.accounts_db, "default", decoded, allow_create=True)
        self.assertTrue(self.accounts_db.user_has_store_access("founder@brand.com", "default"))

        # Default AUTH_REQUIRED is true; explicit false disables it
        orig = os.environ.get("AUTH_REQUIRED")
        try:
            os.environ.pop("AUTH_REQUIRED", None)
            self.assertTrue(auth.auth_is_required())
            with self.assertRaises(HTTPException) as ctx3:
                auth.get_optional_user(None)
            self.assertEqual(ctx3.exception.status_code, 401)
            os.environ["AUTH_REQUIRED"] = "false"
            self.assertFalse(auth.auth_is_required())
            self.assertIsNone(auth.get_optional_user(None))
        finally:
            if orig is None:
                os.environ.pop("AUTH_REQUIRED", None)
            else:
                os.environ["AUTH_REQUIRED"] = orig

    def test_cohort_compare_and_synthesized_datasets(self):
        from pathlib import Path

        # 1. Verify synthesized CSV, XLSX, and Month-7 append datasets parse & merge cleanly
        base_rows = gp.parse_orders_csv_text(Path("synthesized_d2c_orders.csv").read_text())
        xlsx_csv = gp.parse_xlsx_bytes_to_csv_text(Path("synthesized_d2c_orders.xlsx").read_bytes())
        xlsx_rows = gp.parse_orders_csv_text(xlsx_csv)
        self.assertEqual(len(base_rows), len(xlsx_rows))
        self.assertGreater(len(base_rows), 900)

        append_rows = gp.parse_orders_csv_text(Path("synthesized_d2c_month7_append.csv").read_text())
        merged, merge_stats = gp.merge_order_rows(base_rows, append_rows)
        self.assertEqual(merge_stats["updated_rows"], 5)
        self.assertGreater(merge_stats["added_rows"], 90)

        enriched = gp.compute_local_graph_analytics(gp.build_graph_payload(merged))
        self.assertEqual(len(enriched["products"]), 16)
        self.assertTrue(enriched["products"]["SKN-RET-09"]["toxic_warning"])
        self.assertEqual(enriched["products"]["HAR-MSK-08"]["inventory_qty"], 0)
        self.assertGreater(enriched["products"]["SKN-MINI-01"]["max_cpa_ltv"], 0)

        # 2. Verify cohort comparison endpoint
        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord({"order_id": "O1", "customer_id": "C1", "order_date": "2026-01-10", "line_rev": 20.0}),
                FakeRecord({"order_id": "O2", "customer_id": "C1", "order_date": "2026-03-10", "line_rev": 40.0}),
                FakeRecord({"order_id": "O3", "customer_id": "C1", "order_date": "2026-03-25", "line_rev": 50.0}),
            ],
            None,
            None,
        )
        cmp_res = main.get_cohort_comparison(window_days=30, store_id="default")
        self.assertEqual(cmp_res["recent"]["orders"], 2)
        self.assertEqual(cmp_res["recent"]["revenue"], 90.0)
        self.assertEqual(cmp_res["recent"]["repeat_rate"], 1.0)
        self.assertEqual(cmp_res["prior"]["orders"], 0)

    def test_non_merchandise_filtering_subscription_separation_and_empirical_bayes(self):
        hygiene_csv = (
            "order_id,customer_id,order_date,sku,product_name,category,price,unit_cost,qty,Selling Plan Name,Tags\n"
            "ORD-1,C-1,2026-01-01,CLN-01,Vitamin C Gel Cleanser,Skincare,24.0,7.0,1,,\n"
            "ORD-1,C-1,2026-01-01,GWP-01,Free Travel Sample,Gifts,0.0,0.0,1,,\n"
            "ORD-1,C-1,2026-01-01,ROUTE-01,Route Package Protection,Protection,2.95,0.0,1,,\n"
            "ORD-1,C-1,2026-01-01,GC-50,Digital Gift Card $50,Gift Cards,50.0,0.0,1,,\n"
            "ORD-1,C-1,2026-01-01,TIP-01,Order Tip,Fees,3.0,0.0,1,,\n"
            "ORD-2,C-1,2026-01-31,CLN-01,Vitamin C Gel Cleanser,Skincare,24.0,7.0,1,Deliver every 30 days,Subscription Recurring Order\n"
            "ORD-3,C-2,2026-01-05,CLN-01,Vitamin C Gel Cleanser,Skincare,24.0,7.0,1,,\n"
            "ORD-4,C-2,2026-02-14,CLN-01,Vitamin C Gel Cleanser,Skincare,24.0,7.0,1,,\n"
        )
        rows, stats = gp.parse_orders_csv_text(hygiene_csv, return_stats=True, exclude_non_merchandise=True)
        self.assertEqual(len(rows), 4)
        self.assertEqual(stats["skipped_rows"], 0)
        self.assertEqual(stats["excluded_non_merchandise_rows"], 4)
        self.assertEqual(stats["subscription_rows_detected"], 1)
        self.assertIn("zero_price_freebie", stats["non_merchandise_breakdown"])
        self.assertIn("shipping_protection", stats["non_merchandise_breakdown"])
        self.assertIn("gift_card", stats["non_merchandise_breakdown"])
        self.assertIn("tip_or_fee", stats["non_merchandise_breakdown"])

        # Turning off exclusion keeps the non-merchandise rows
        all_rows, all_stats = gp.parse_orders_csv_text(
            hygiene_csv, return_stats=True, exclude_non_merchandise=False
        )
        self.assertEqual(len(all_rows), 8)
        self.assertEqual(all_stats["excluded_non_merchandise_rows"], 0)

        # Subscription vs organic reorder separation + Empirical Bayes smoothing
        enriched = gp.compute_local_graph_analytics(
            gp.build_graph_payload(rows, reference_date=date(2026, 3, 1))
        )
        cln = enriched["products"]["CLN-01"]
        self.assertEqual(cln["reorder_count"], 2)
        self.assertEqual(cln["organic_reorder_count"], 1)
        self.assertEqual(cln["subscription_reorder_count"], 1)
        self.assertEqual(cln["subscription_share"], 0.5)
        self.assertEqual(cln["organic_median_reorder_days"], 40.0)
        self.assertEqual(cln["sample_confidence"], "low")
        self.assertGreater(cln["smoothed_max_cpa_ltv"], 0)

    def test_klaviyo_profiles_export(self):
        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord(
                    {
                        "customer_id": "C-1",
                        "segment": "vip_repeat",
                        "buyer_group": 0,
                        "order_count": 4,
                        "total_spend": 140.0,
                        "last_order_date": "2026-02-15",
                        "days_since_last_order": 32,
                        "expected_reorder_days": 28.0,
                        "churn_risk": "medium",
                        "future_vip_score": 0.0,
                        "recommended_next_sku": "SRM-02",
                        "recommended_next_product": "Niacinamide 10% Serum",
                    }
                )
            ],
            None,
            None,
        )
        csv_resp = main.export_klaviyo_profiles(format="csv", store_id="default")
        self.assertEqual(csv_resp.media_type, "text/csv")
        body = csv_resp.body.decode("utf-8")
        self.assertIn("customer_id,segment,buyer_group", body)
        self.assertIn("C-1,vip_repeat,0,4,140.0", body)

        json_resp = main.export_klaviyo_profiles(format="json", store_id="default")
        self.assertEqual(len(json_resp), 1)
        self.assertEqual(json_resp[0]["recommended_next_sku"], "SRM-02")

    def test_inventory_runway_discount_impact_and_alerts(self):
        # 1. Inventory runway calculation
        inv_csv = (
            "order_id,customer_id,order_date,sku,product_name,category,price,qty,inventory_qty\n"
            "O1,C1,2026-01-01,SK-1,Serum,Skincare,30.0,10,5\n"
            "O2,C2,2026-01-10,SK-1,Serum,Skincare,30.0,20,5\n"
        )
        rows = gp.parse_orders_csv_text(inv_csv)
        enriched = gp.compute_local_graph_analytics(gp.build_graph_payload(rows))
        p = enriched["products"]["SK-1"]
        self.assertEqual(p["stockout_risk"], "low_runway")
        self.assertLessEqual(p["days_of_stock_left"], 14.0)

        # 2. Discount impact endpoint
        self.mock_driver.execute_query.return_value = (
            [
                FakeRecord({"discount_pct": 0.0, "order_count": 3, "total_spend": 120.0, "total_margin": 80.0, "segment": "vip_repeat"}),
                FakeRecord({"discount_pct": 25.0, "order_count": 1, "total_spend": 25.0, "total_margin": 10.0, "segment": "one_and_done"}),
            ],
            None,
            None,
        )
        di = main.get_discount_impact(store_id="default")
        self.assertEqual(len(di), 2)
        self.assertEqual(di[0]["tier"], "Full price (0% off)")
        self.assertEqual(di[0]["vip_rate"], 1.0)
        self.assertEqual(di[1]["tier"], "Heavy discount (>15% off)")
        self.assertEqual(di[1]["repeat_rate"], 0.0)

        # 3. Store alerts endpoint
        self.mock_driver.execute_query.side_effect = [
            ([FakeRecord({"sku": "SK-1", "name": "Serum", "gateway_score": 0.5, "inventory_qty": 5, "days_of_stock_left": 1.7, "stockout_risk": "low_runway", "toxic_warning": True, "return_rate": 0.2})], None, None),
            ([FakeRecord({"overdue_vips": 4, "high_churn": 8})], None, None),
        ]
        alerts = main.get_store_alerts(store_id="default")
        self.assertEqual(len(alerts), 3)
        self.assertTrue(any("Low stock runway" in a["title"] for a in alerts))
        self.assertTrue(any("High return rate" in a["title"] for a in alerts))
        self.assertTrue(any("VIP repeat buyers" in a["title"] for a in alerts))


if __name__ == "__main__":
    unittest.main()
