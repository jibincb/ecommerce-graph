import base64
import csv
import io
import os
import uuid
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from itertools import combinations
from typing import Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from neo4j import GraphDatabase
from pydantic import BaseModel, Field

from graph_pipeline import (
    ingest_store_orders,
    parse_orders_csv_text,
    parse_xlsx_bytes_to_csv_text,
)

load_dotenv()

driver = None

STORE_FILTER_P = "(p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default'))"
STORE_FILTER_A = "(a.store_id = $store_id OR (a.store_id IS NULL AND $store_id = 'default'))"
STORE_FILTER_C = "(c.store_id = $store_id OR (c.store_id IS NULL AND $store_id = 'default'))"


@asynccontextmanager
async def lifespan(app: FastAPI):
    global driver
    driver = GraphDatabase.driver(
        os.environ["NEO4J_URI"],
        auth=(os.environ["NEO4J_USERNAME"], os.environ["NEO4J_PASSWORD"]),
    )
    yield
    driver.close()


app = FastAPI(
    title="D2C Gateway SKU & Bundle Intelligence API",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def resolve_store_id(
    store_id: str | None = Query(default=None),
    x_store_id: str | None = Header(default=None),
) -> str:
    raw = (store_id or x_store_id or "default").strip()
    return raw or "default"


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


class ExcelParseBody(BaseModel):
    file_base64: str = Field(min_length=1)


class AttributionEventBody(BaseModel):
    store_id: str = "default"
    event_type: Literal["impression", "click", "conversion"]
    source: Literal["gateway_ad", "bundle_offer", "replenishment_flow", "cart_upsell"]
    sku: str | None = None
    bundle_skus: list[str] = Field(default_factory=list)
    revenue: float = Field(default=0.0, ge=0.0)


@app.get("/health")
def health():
    driver.verify_connectivity()
    return {"status": "ok"}


@app.get("/stores")
def list_stores():
    """List stores present in the graph with product and customer counts."""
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
        round(coalesce(p.gateway_score, 0.0), 4) AS gateway_score,
        round(coalesce(p.first_order_gateway_score, p.gateway_score), 4) AS first_order_gateway_score,
        coalesce(p.first_order_buyers, 0) AS first_order_buyers,
        coalesce(p.first_order_repeat_buyers, 0) AS first_order_repeat_buyers,
        round(coalesce(p.first_order_repeat_rate, 0.0), 4) AS first_order_repeat_rate,
        round(coalesce(p.avg_first_buyer_ltv, p.price), 2) AS avg_first_buyer_ltv,
        p.persona_cluster AS persona_cluster,
        round(coalesce(p.bridge_score, 0.0), 4) AS bridge_score,
        coalesce(p.cross_persona_links, 0) AS cross_persona_links,
        coalesce(p.is_bridge_sku, false) AS is_bridge_sku,
        coalesce(p.return_count, 0) AS return_count,
        round(coalesce(p.return_rate, 0.0), 4) AS return_rate,
        p.avg_rating AS avg_rating,
        p.inventory_qty AS inventory_qty,
        coalesce(p.toxic_warning, false) AS toxic_warning,
        repeat_transitions_triggered,
        first_order_transitions,
        downstream_revenue,
        downstream_margin,
        avg_days_to_repeat,
        coalesce(p.reorder_count, 0) AS reorder_count,
        p.median_reorder_days AS median_reorder_days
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
    store_id: str = Depends(resolve_store_id),
):
    """Products ranked by same-SKU repeat purchases and reorder cadence for subscriptions."""
    query = f"""
    MATCH (p:Product)
    WHERE {STORE_FILTER_P} AND coalesce(p.reorder_count, 0) > 0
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
        round(p.price * p.reorder_count, 2) AS replenishment_revenue
    ORDER BY reorder_count DESC, replenishment_revenue DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, store_id=store_id, limit=limit)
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
        "bridge_skus": r_d.get("bridge_skus") or 0,
    }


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
def parse_excel_upload(body: ExcelParseBody):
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
    store_id: str = Depends(resolve_store_id),
    mode: Literal["replace", "append"] = Query(default="replace"),
):
    """Ingest order line-item CSV in replace or append mode and refresh store analytics."""
    content_type = (request.headers.get("content-type") or "").lower()
    column_mapping: dict[str, str] | None = None
    ingest_mode = mode
    if "application/json" in content_type:
        payload_json = await request.json()
        body = CsvIngestBody(**payload_json)
        csv_text = body.csv_text
        target_store = body.store_id.strip() or store_id
        column_mapping = body.column_mapping
        ingest_mode = body.mode
    else:
        raw_bytes = await request.body()
        csv_text = raw_bytes.decode("utf-8")
        target_store = store_id

    try:
        rows, parse_stats = parse_orders_csv_text(
            csv_text,
            column_mapping=column_mapping,
            return_stats=True,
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
def record_attribution_event(body: AttributionEventBody):
    """Record an impression, click, or conversion attributed to a merchandising insight."""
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
        store_id=body.store_id.strip() or "default",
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
