"""Shared CSV ingestion, graph construction, local GDS-compatible analytics, and Neo4j persistence."""

from __future__ import annotations

import csv
import io
import math
import statistics
from collections import Counter, defaultdict
from datetime import date
from itertools import combinations
from typing import Any


DEFAULT_COST_RATIO = 0.35


def _parse_date(value: str) -> date:
    return date.fromisoformat(value.strip()[:10])


def _safe_float(value: Any, default: float = 0.0) -> float:
    if value is None or str(value).strip() == "":
        return default
    return float(value)


def _safe_int(value: Any, default: int = 1) -> int:
    if value is None or str(value).strip() == "":
        return default
    return int(float(value))


def parse_orders_csv_text(csv_text: str) -> list[dict[str, Any]]:
    """Parse CSV text into normalized order line-item dictionaries."""
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    if not reader.fieldnames:
        raise ValueError("CSV file is empty or missing a header row.")

    required = {"order_id", "customer_id", "order_date", "sku", "product_name", "category", "price", "qty"}
    normalized_fields = {f.strip().lower(): f for f in reader.fieldnames if f}
    missing = required - set(normalized_fields.keys())
    if missing:
        raise ValueError(f"CSV missing required columns: {', '.join(sorted(missing))}")

    rows: list[dict[str, Any]] = []
    for raw in reader:
        row = {k.strip().lower(): (v.strip() if isinstance(v, str) else v) for k, v in raw.items() if k}
        if not row.get("order_id") or not row.get("customer_id") or not row.get("sku"):
            continue
        price = _safe_float(row.get("price"), 0.0)
        raw_cost = row.get("unit_cost") or row.get("cost")
        cost_estimated = raw_cost is None or str(raw_cost).strip() == ""
        cost = round(price * DEFAULT_COST_RATIO, 2) if cost_estimated else _safe_float(raw_cost, 0.0)
        rows.append(
            {
                "order_id": row["order_id"],
                "customer_id": row["customer_id"],
                "order_date": _parse_date(row["order_date"]).isoformat(),
                "sku": row["sku"].upper(),
                "product_name": row["product_name"],
                "category": row["category"] or "General",
                "price": round(price, 2),
                "cost": round(cost, 2),
                "cost_estimated": cost_estimated,
                "qty": max(1, _safe_int(row.get("qty"), 1)),
            }
        )
    if not rows:
        raise ValueError("CSV contained no valid order rows.")
    return rows


def build_graph_payload(
    rows: list[dict[str, Any]],
    store_id: str = "default",
    reference_date: date | None = None,
) -> dict[str, Any]:
    """Build node/relationship payloads and summary metrics from normalized order rows."""
    products: dict[str, dict[str, Any]] = {}
    customers_orders: dict[str, dict[tuple[str, str], list[dict[str, Any]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    purchased_by: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"total_qty": 0, "order_count": 0, "total_spend": 0.0, "_orders": set()}
    )

    max_order_date: date | None = None

    for row in rows:
        sku = row["sku"].upper()
        cid = row["customer_id"]
        oid = row["order_id"]
        odate = _parse_date(row["order_date"])
        qty = int(row["qty"])
        price = float(row["price"])
        cost = float(row.get("cost", round(price * DEFAULT_COST_RATIO, 2)))
        margin = round(price - cost, 2)
        margin_pct = round((margin / price), 4) if price > 0 else 0.0

        if max_order_date is None or odate > max_order_date:
            max_order_date = odate

        products[sku] = {
            "key": f"{store_id}:{sku}",
            "store_id": store_id,
            "sku": sku,
            "name": row["product_name"],
            "category": row["category"],
            "price": round(price, 2),
            "cost": round(cost, 2),
            "margin": margin,
            "margin_pct": margin_pct,
            "cost_estimated": bool(row.get("cost_estimated", True)),
        }

        pb = purchased_by[(sku, cid)]
        pb["total_qty"] += qty
        pb["total_spend"] = round(pb["total_spend"] + price * qty, 2)
        pb["_orders"].add(oid)
        pb["order_count"] = len(pb["_orders"])

        customers_orders[cid][(odate.isoformat(), oid)].append(
            {"sku": sku, "qty": qty, "price": price, "margin": margin}
        )

    ref_date = reference_date or max_order_date or date.today()

    co_purchased: dict[tuple[str, str], int] = defaultdict(int)
    followed_stats: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {
            "transitions": 0,
            "first_order_transitions": 0,
            "downstream_revenue": 0.0,
            "downstream_margin": 0.0,
            "days": [],
        }
    )
    reorder_stats: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"reorders": 0, "customers": set(), "days": []}
    )
    first_order_sku_outcomes: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"first_buyers": 0, "repeat_buyers": 0, "total_ltv": 0.0}
    )

    customer_nodes: dict[str, dict[str, Any]] = {}
    customer_sku_map: dict[str, list[str]] = defaultdict(list)

    for cid, order_map in customers_orders.items():
        ordered = sorted(order_map.items(), key=lambda x: (x[0][0], x[0][1]))
        order_count = len(ordered)
        first_date_str = ordered[0][0][0]
        last_date_str = ordered[-1][0][0]
        first_date = _parse_date(first_date_str)
        last_date = _parse_date(last_date_str)

        total_spend = 0.0
        total_margin = 0.0
        for (_, _), items in ordered:
            skus_in_order = sorted({it["sku"] for it in items})
            for a, b in combinations(skus_in_order, 2):
                co_purchased[(a, b)] += 1
            for it in items:
                total_spend += it["price"] * it["qty"]
                total_margin += it["margin"] * it["qty"]
                customer_sku_map[cid].append(it["sku"])

        first_order_skus = sorted({it["sku"] for it in ordered[0][1]})
        primary_first_sku = first_order_skus[0]
        for fsku in first_order_skus:
            first_order_sku_outcomes[fsku]["first_buyers"] += 1
            if order_count >= 2:
                first_order_sku_outcomes[fsku]["repeat_buyers"] += 1
            first_order_sku_outcomes[fsku]["total_ltv"] += total_spend

        segment = "vip_repeat" if order_count >= 3 else ("repeat" if order_count == 2 else "one_and_done")
        customer_nodes[cid] = {
            "key": f"{store_id}:{cid}",
            "store_id": store_id,
            "customer_id": cid,
            "first_order_date": first_date.isoformat(),
            "last_order_date": last_date.isoformat(),
            "order_count": order_count,
            "total_spend": round(total_spend, 2),
            "total_margin": round(total_margin, 2),
            "avg_order_value": round(total_spend / order_count, 2),
            "first_order_sku": primary_first_sku,
            "segment": segment,
            "days_since_last_order": max(0, (ref_date - last_date).days),
        }

        for idx in range(order_count - 1):
            earlier_date = _parse_date(ordered[idx][0][0])
            later_date = _parse_date(ordered[idx + 1][0][0])
            gap_days = max(1, (later_date - earlier_date).days)

            earlier_skus = {it["sku"] for it in ordered[idx][1]}
            later_items_by_sku: dict[str, dict[str, float]] = defaultdict(
                lambda: {"revenue": 0.0, "margin": 0.0}
            )
            for it in ordered[idx + 1][1]:
                later_items_by_sku[it["sku"]]["revenue"] += it["price"] * it["qty"]
                later_items_by_sku[it["sku"]]["margin"] += it["margin"] * it["qty"]

            for later_sku, vals in later_items_by_sku.items():
                for earlier_sku in earlier_skus:
                    if later_sku == earlier_sku:
                        rs = reorder_stats[earlier_sku]
                        rs["reorders"] += 1
                        rs["customers"].add(cid)
                        rs["days"].append(gap_days)
                    else:
                        st = followed_stats[(later_sku, earlier_sku)]
                        st["transitions"] += 1
                        if idx == 0:
                            st["first_order_transitions"] += 1
                        st["downstream_revenue"] = round(st["downstream_revenue"] + vals["revenue"], 2)
                        st["downstream_margin"] = round(st["downstream_margin"] + vals["margin"], 2)
                        st["days"].append(gap_days)

    followed_rows: list[dict[str, Any]] = []
    for (later_sku, earlier_sku), st in followed_stats.items():
        days_list = st["days"]
        avg_days = round(sum(days_list) / len(days_list), 1)
        med_days = round(float(statistics.median(days_list)), 1)
        # Weight transitions by downstream margin factor so high-LTV journeys rank higher
        ltv_weight = round(st["transitions"] + (st["downstream_margin"] / 50.0), 4)
        followed_rows.append(
            {
                "later": later_sku,
                "earlier": earlier_sku,
                "transitions": st["transitions"],
                "first_order_transitions": st["first_order_transitions"],
                "downstream_revenue": round(st["downstream_revenue"], 2),
                "downstream_margin": round(st["downstream_margin"], 2),
                "ltv_weight": ltv_weight,
                "avg_days_between": avg_days,
                "median_days_between": med_days,
            }
        )

    reorder_rows: list[dict[str, Any]] = []
    for sku, rs in reorder_stats.items():
        avg_days = round(sum(rs["days"]) / len(rs["days"]), 1)
        med_days = round(float(statistics.median(rs["days"])), 1)
        reorder_rows.append(
            {
                "sku": sku,
                "reorders": rs["reorders"],
                "unique_customers": len(rs["customers"]),
                "avg_days_between": avg_days,
                "median_days_between": med_days,
            }
        )

    reorder_by_sku = {r["sku"]: r for r in reorder_rows}
    for sku, p in products.items():
        fo = first_order_sku_outcomes.get(sku, {"first_buyers": 0, "repeat_buyers": 0, "total_ltv": 0.0})
        fb = fo["first_buyers"]
        rb = fo["repeat_buyers"]
        p["first_order_buyers"] = fb
        p["first_order_repeat_buyers"] = rb
        p["first_order_repeat_rate"] = round(rb / fb, 4) if fb > 0 else 0.0
        p["avg_first_buyer_ltv"] = round(fo["total_ltv"] / fb, 2) if fb > 0 else 0.0

        rr = reorder_by_sku.get(sku)
        p["reorder_count"] = rr["reorders"] if rr else 0
        p["reorder_customers"] = rr["unique_customers"] if rr else 0
        p["avg_reorder_days"] = rr["avg_days_between"] if rr else None
        p["median_reorder_days"] = rr["median_days_between"] if rr else None

    pb_rows = [
        {
            "sku": sku,
            "cid": cid,
            "total_qty": stats["total_qty"],
            "order_count": stats["order_count"],
            "total_spend": stats["total_spend"],
        }
        for (sku, cid), stats in purchased_by.items()
    ]

    cp_rows = [
        {"a": a, "b": b, "count": count} for (a, b), count in co_purchased.items()
    ]

    return {
        "store_id": store_id,
        "reference_date": ref_date.isoformat(),
        "products": products,
        "customers": customer_nodes,
        "customer_sku_map": dict(customer_sku_map),
        "purchased_by": pb_rows,
        "co_purchased": cp_rows,
        "followed_from": followed_rows,
        "reorders": reorder_rows,
    }


def _article_rank(
    nodes: list[str],
    edges: list[tuple[str, str, float]],
    damping: float = 0.85,
    iterations: int = 25,
) -> dict[str, float]:
    """Compute weighted Article Rank matching GDS semantics (average out-degree damping)."""
    if not nodes:
        return {}
    n = len(nodes)
    out_edges: dict[str, list[tuple[str, float]]] = defaultdict(list)
    out_weight_sum: dict[str, float] = defaultdict(float)

    for src, dst, w in edges:
        if w > 0:
            out_edges[src].append((dst, w))
            out_weight_sum[src] += w

    avg_out = sum(out_weight_sum.values()) / n if n > 0 else 1.0
    if avg_out <= 0:
        avg_out = 1.0

    scores = {u: 1.0 / n for u in nodes}
    base = (1.0 - damping) / n
    for _ in range(iterations):
        nxt = {u: base for u in nodes}
        for src, targets in out_edges.items():
            denom = out_weight_sum[src] + avg_out
            if denom <= 0:
                continue
            for dst, w in targets:
                nxt[dst] += damping * scores[src] * (w / denom)
        scores = nxt

    total = sum(scores.values())
    if total > 0:
        scores = {u: round(v / total, 4) for u, v in scores.items()}
    return scores


def _detect_communities(
    nodes: list[str],
    weighted_edges: list[tuple[str, str, float]],
) -> dict[str, int]:
    """Deterministic greedy modularity clustering on weighted undirected similarity graph."""
    if not nodes:
        return {}
    adj: dict[str, dict[str, float]] = defaultdict(dict)
    k: dict[str, float] = defaultdict(float)
    m2 = 0.0
    for u, v, w in weighted_edges:
        if u == v or w <= 0:
            continue
        adj[u][v] = adj[u].get(v, 0.0) + w
        adj[v][u] = adj[v].get(u, 0.0) + w
        k[u] += w
        k[v] += w
        m2 += 2.0 * w

    comm = {u: idx for idx, u in enumerate(sorted(nodes))}
    if m2 <= 0:
        return comm

    comm_tot = {comm[u]: k[u] for u in nodes}
    for _ in range(15):
        moved = False
        for u in sorted(nodes):
            c_old = comm[u]
            comm_tot[c_old] -= k[u]
            neighbor_weights: dict[int, float] = defaultdict(float)
            for v, w in adj[u].items():
                neighbor_weights[comm[v]] += w

            best_c = c_old
            best_gain = 0.0
            for c_cand, w_in in neighbor_weights.items():
                gain = w_in - (k[u] * comm_tot[c_cand]) / m2
                if gain > best_gain + 1e-12 or (
                    abs(gain - best_gain) <= 1e-12 and c_cand < best_c and gain > 0
                ):
                    best_gain = gain
                    best_c = c_cand

            comm[u] = best_c
            comm_tot[best_c] = comm_tot.get(best_c, 0.0) + k[u]
            if best_c != c_old:
                moved = True
        if not moved:
            break

    # Re-index communities 0..K-1 ordered by descending cluster size
    counts = Counter(comm.values())
    ordered_ids = [cid for cid, _ in counts.most_common()]
    remap = {old: idx for idx, old in enumerate(ordered_ids)}
    return {u: remap[c] for u, c in comm.items()}


def compute_local_graph_analytics(
    payload: dict[str, Any],
    similarity_cutoff: float = 0.15,
    top_k: int = 5,
) -> dict[str, Any]:
    """Compute SIMILAR_BUNDLE, gateway_score, persona_cluster, customer personas, and churn risk."""
    products: dict[str, dict[str, Any]] = payload["products"]
    customers: dict[str, dict[str, Any]] = payload["customers"]
    purchased_by: list[dict[str, Any]] = payload["purchased_by"]
    followed_from: list[dict[str, Any]] = payload["followed_from"]
    customer_sku_map: dict[str, list[str]] = payload["customer_sku_map"]

    skus = sorted(products.keys())

    # 1. Node Similarity (Jaccard) on Product -> Customer
    buyers_by_sku: dict[str, set[str]] = defaultdict(set)
    for row in purchased_by:
        buyers_by_sku[row["sku"]].add(row["cid"])

    similar_edges: list[dict[str, Any]] = []
    undirected_sim: list[tuple[str, str, float]] = []
    for sku_a in skus:
        set_a = buyers_by_sku.get(sku_a, set())
        if not set_a:
            continue
        scored: list[tuple[str, float]] = []
        for sku_b in skus:
            if sku_a == sku_b:
                continue
            set_b = buyers_by_sku.get(sku_b, set())
            if not set_b:
                continue
            union = len(set_a | set_b)
            sim = len(set_a & set_b) / union if union else 0.0
            if sim >= similarity_cutoff:
                scored.append((sku_b, round(sim, 4)))
        scored.sort(key=lambda x: (-x[1], x[0]))
        for sku_b, score in scored[:top_k]:
            similar_edges.append({"a": sku_a, "b": sku_b, "score": score})
            if sku_a < sku_b:
                undirected_sim.append((sku_a, sku_b, score))

    # 2. Article Rank for LTV-weighted gateway_score and Order #1 gateway_score
    ltv_edges = [(f["later"], f["earlier"], f["ltv_weight"]) for f in followed_from]
    first_order_edges = [
        (f["later"], f["earlier"], float(f["first_order_transitions"]))
        for f in followed_from
        if f["first_order_transitions"] > 0
    ]

    gateway_scores = _article_rank(skus, ltv_edges)
    first_order_scores = _article_rank(skus, first_order_edges)

    # 3. Community detection for buyer personas
    clusters = _detect_communities(skus, undirected_sim)

    for sku, p in products.items():
        p["gateway_score"] = gateway_scores.get(sku, 0.0)
        p["first_order_gateway_score"] = first_order_scores.get(sku, 0.0)
        p["persona_cluster"] = clusters.get(sku, 0)

    # 4. Customer persona assignment & churn risk
    followup_days_by_sku: dict[str, list[float]] = defaultdict(list)
    for f in followed_from:
        followup_days_by_sku[f["earlier"]].append(f["median_days_between"])

    expected_cadence_by_sku: dict[str, float] = {}
    for sku, p in products.items():
        if p.get("median_reorder_days"):
            expected_cadence_by_sku[sku] = float(p["median_reorder_days"])
        elif followup_days_by_sku.get(sku):
            expected_cadence_by_sku[sku] = round(
                float(statistics.median(followup_days_by_sku[sku])), 1
            )
        else:
            expected_cadence_by_sku[sku] = 35.0

    for cid, cust in customers.items():
        bought = customer_sku_map.get(cid, [])
        cluster_counts = Counter(products[s]["persona_cluster"] for s in bought if s in products)
        cust["persona_cluster"] = cluster_counts.most_common(1)[0][0] if cluster_counts else 0
        last_sku = bought[-1] if bought else cust["first_order_sku"]
        expected_days = expected_cadence_by_sku.get(last_sku, 35.0)
        days_since = cust["days_since_last_order"]
        ratio = days_since / expected_days if expected_days > 0 else 1.0
        cust["expected_reorder_days"] = round(expected_days, 1)
        if ratio >= 1.5:
            cust["churn_risk"] = "high"
        elif ratio >= 1.0:
            cust["churn_risk"] = "medium"
        else:
            cust["churn_risk"] = "low"

    payload["similar_bundles"] = similar_edges
    return payload


def write_store_graph_to_neo4j(driver: Any, payload: dict[str, Any]) -> dict[str, int]:
    """Persist a store's graph (products, customers, edges, and analytics) into Neo4j."""
    store_id = payload["store_id"]

    # Upgrade legacy single-property constraints if present so multi-store keys work cleanly.
    driver.execute_query("DROP CONSTRAINT product_sku IF EXISTS")
    driver.execute_query("DROP CONSTRAINT customer_id IF EXISTS")
    driver.execute_query(
        "CREATE CONSTRAINT product_key IF NOT EXISTS FOR (p:Product) REQUIRE p.key IS UNIQUE"
    )
    driver.execute_query(
        "CREATE CONSTRAINT customer_key IF NOT EXISTS FOR (c:Customer) REQUIRE c.key IS UNIQUE"
    )

    driver.execute_query(
        """
        MATCH (n)
        WHERE (n:Product OR n:Customer)
          AND (n.store_id = $store_id OR (n.store_id IS NULL AND $store_id = 'default'))
        DETACH DELETE n
        """,
        store_id=store_id,
    )

    product_rows = list(payload["products"].values())
    driver.execute_query(
        """
        UNWIND $rows AS row
        MERGE (p:Product {key: row.key})
        SET p.store_id = row.store_id,
            p.sku = row.sku,
            p.name = row.name,
            p.category = row.category,
            p.price = row.price,
            p.cost = row.cost,
            p.margin = row.margin,
            p.margin_pct = row.margin_pct,
            p.cost_estimated = row.cost_estimated,
            p.first_order_buyers = row.first_order_buyers,
            p.first_order_repeat_buyers = row.first_order_repeat_buyers,
            p.first_order_repeat_rate = row.first_order_repeat_rate,
            p.avg_first_buyer_ltv = row.avg_first_buyer_ltv,
            p.reorder_count = row.reorder_count,
            p.reorder_customers = row.reorder_customers,
            p.avg_reorder_days = row.avg_reorder_days,
            p.median_reorder_days = row.median_reorder_days,
            p.gateway_score = row.gateway_score,
            p.first_order_gateway_score = row.first_order_gateway_score,
            p.persona_cluster = row.persona_cluster
        """,
        rows=product_rows,
    )

    customer_rows = list(payload["customers"].values())
    driver.execute_query(
        """
        UNWIND $rows AS row
        MERGE (c:Customer {key: row.key})
        SET c.store_id = row.store_id,
            c.customer_id = row.customer_id,
            c.first_order_date = row.first_order_date,
            c.last_order_date = row.last_order_date,
            c.order_count = row.order_count,
            c.total_spend = row.total_spend,
            c.total_margin = row.total_margin,
            c.avg_order_value = row.avg_order_value,
            c.first_order_sku = row.first_order_sku,
            c.segment = row.segment,
            c.days_since_last_order = row.days_since_last_order,
            c.expected_reorder_days = row.expected_reorder_days,
            c.churn_risk = row.churn_risk,
            c.persona_cluster = row.persona_cluster
        """,
        rows=customer_rows,
    )

    pb_rows = [
        {"pkey": f"{store_id}:{r['sku']}", "ckey": f"{store_id}:{r['cid']}", **r}
        for r in payload["purchased_by"]
    ]
    if pb_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (p:Product {key: row.pkey}), (c:Customer {key: row.ckey})
            MERGE (p)-[r:PURCHASED_BY]->(c)
            SET r.total_qty = row.total_qty,
                r.order_count = row.order_count,
                r.total_spend = row.total_spend
            """,
            rows=pb_rows,
        )

    cp_rows = [
        {"akey": f"{store_id}:{r['a']}", "bkey": f"{store_id}:{r['b']}", "count": r["count"]}
        for r in payload["co_purchased"]
    ]
    if cp_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (a:Product {key: row.akey}), (b:Product {key: row.bkey})
            MERGE (a)-[r:CO_PURCHASED]->(b)
            SET r.same_cart_orders = row.count
            """,
            rows=cp_rows,
        )

    ff_rows = [
        {"lkey": f"{store_id}:{r['later']}", "ekey": f"{store_id}:{r['earlier']}", **r}
        for r in payload["followed_from"]
    ]
    if ff_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (later:Product {key: row.lkey}), (earlier:Product {key: row.ekey})
            MERGE (later)-[r:FOLLOWED_FROM]->(earlier)
            SET r.transitions = row.transitions,
                r.first_order_transitions = row.first_order_transitions,
                r.downstream_revenue = row.downstream_revenue,
                r.downstream_margin = row.downstream_margin,
                r.ltv_weight = row.ltv_weight,
                r.avg_days_between = row.avg_days_between,
                r.median_days_between = row.median_days_between
            """,
            rows=ff_rows,
        )

    ro_rows = [{"pkey": f"{store_id}:{r['sku']}", **r} for r in payload.get("reorders", [])]
    if ro_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (p:Product {key: row.pkey})
            MERGE (p)-[r:REORDERED]->(p)
            SET r.reorders = row.reorders,
                r.unique_customers = row.unique_customers,
                r.avg_days_between = row.avg_days_between,
                r.median_days_between = row.median_days_between
            """,
            rows=ro_rows,
        )

    sb_rows = [
        {"akey": f"{store_id}:{r['a']}", "bkey": f"{store_id}:{r['b']}", "score": r["score"]}
        for r in payload.get("similar_bundles", [])
    ]
    if sb_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (a:Product {key: row.akey}), (b:Product {key: row.bkey})
            MERGE (a)-[r:SIMILAR_BUNDLE]->(b)
            SET r.score = row.score
            """,
            rows=sb_rows,
        )

    return {
        "products": len(product_rows),
        "customers": len(customer_rows),
        "purchase_edges": len(pb_rows),
        "co_purchased_edges": len(cp_rows),
        "repeat_transitions": len(ff_rows),
        "reorder_edges": len(ro_rows),
        "similar_bundles": len(sb_rows),
    }
