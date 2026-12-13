import os
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from neo4j import GraphDatabase

load_dotenv()

driver = None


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
    version="1.0.0",
    lifespan=lifespan,
)
from fastapi.middleware.cors import CORSMiddleware

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    driver.verify_connectivity()
    return {"status": "ok"}


@app.get("/gateway-skus")
def get_gateway_skus(limit: int = 10):
    """Products ranked by their power to trigger multi-order repeat buyers."""
    query = """
    MATCH (p:Product)
    WHERE p.gateway_score IS NOT NULL
    OPTIONAL MATCH (:Product)-[f:FOLLOWED_FROM]->(p)
    RETURN
        p.sku AS sku,
        p.name AS name,
        p.category AS category,
        p.price AS price,
        round(p.gateway_score, 4) AS gateway_score,
        p.persona_cluster AS persona_cluster,
        coalesce(sum(f.transitions), 0) AS repeat_transitions_triggered
    ORDER BY gateway_score DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, limit=limit)
    return [r.data() for r in records]


@app.get("/bundles")
def get_bundle_opportunities(min_score: float = 0.2, limit: int = 15):
    """High-affinity product pairs, separating hidden cross-order bundles from obvious cart pairs."""
    query = """
    MATCH (a:Product)-[s:SIMILAR_BUNDLE]->(b:Product)
    WHERE a.sku < b.sku AND s.score >= $min_score
    OPTIONAL MATCH (a)-[c:CO_PURCHASED]-(b)
    WITH a, b, s.score AS similarity_score, coalesce(c.same_cart_orders, 0) AS same_cart_orders
    RETURN
        a.sku AS sku_a,
        a.name AS product_a,
        b.sku AS sku_b,
        b.name AS product_b,
        round(a.price + b.price, 2) AS combined_price,
        round(similarity_score, 3) AS similarity_score,
        same_cart_orders,
        CASE
            WHEN same_cart_orders <= 2 THEN 'hidden_cross_order_bundle'
            ELSE 'frequent_same_cart_bundle'
        END AS insight_type
    ORDER BY similarity_score DESC
    LIMIT $limit
    """
    records, _, _ = driver.execute_query(query, min_score=min_score, limit=limit)
    return [r.data() for r in records]


@app.get("/personas")
def get_buyer_personas():
    """Louvain product communities for Klaviyo or Meta audience segmentation."""
    query = """
    MATCH (p:Product)
    WHERE p.persona_cluster IS NOT NULL
    WITH p ORDER BY p.gateway_score DESC
    RETURN
        p.persona_cluster AS persona_id,
        count(p) AS sku_count,
        round(avg(p.price), 2) AS avg_sku_price,
        collect({
            sku: p.sku,
            name: p.name,
            gateway_score: round(p.gateway_score, 4)
        }) AS products
    ORDER BY sku_count DESC
    """
    records, _, _ = driver.execute_query(query)
    return [r.data() for r in records]


@app.get("/recommend/{sku}")
def recommend_for_sku(sku: str):
    """Next-best-product recommendations for post-purchase email flows."""
    query = """
    MATCH (p:Product {sku: $sku})
    OPTIONAL MATCH (p)-[s:SIMILAR_BUNDLE]->(sim:Product)
    WITH p, s, sim
    ORDER BY s.score DESC
    WITH p, collect({sku: sim.sku, name: sim.name, similarity: round(s.score, 3)}) AS similar_bundles
    OPTIONAL MATCH (nxt:Product)-[f:FOLLOWED_FROM]->(p)
    WITH p, similar_bundles, nxt, f
    ORDER BY f.transitions DESC
    RETURN
        p.sku AS sku,
        p.name AS name,
        round(p.gateway_score, 4) AS gateway_score,
        similar_bundles[0..3] AS top_bundles,
        collect({sku: nxt.sku, name: nxt.name, repeat_transitions: f.transitions})[0..3] AS top_next_order_skus
    """
    records, _, _ = driver.execute_query(query, sku=sku.upper())
    if not records:
        raise HTTPException(status_code=404, detail=f"SKU '{sku}' not found.")
    return records[0].data()