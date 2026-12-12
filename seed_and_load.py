import csv
import os
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
import random
from collections import defaultdict
from datetime import date, timedelta
from itertools import combinations

from dotenv import load_dotenv
from neo4j import GraphDatabase

load_dotenv()

PRODUCTS = [
    # Skincare persona (CLN-01 is the intentional gateway SKU)
    ("CLN-01", "Vitamin C Gel Cleanser", "Skincare", 18.0),
    ("SRM-02", "Niacinamide 10% Serum", "Skincare", 34.0),
    ("MOI-03", "Ceramide Barrier Cream", "Skincare", 38.0),
    ("SPF-04", "Matte Daily SPF 50", "Skincare", 26.0),
    ("EYE-05", "Peptide Eye Gel", "Skincare", 32.0),
    # Haircare persona (SHP-01 is the intentional gateway SKU)
    ("SHP-01", "Rosemary Scalp Shampoo", "Haircare", 22.0),
    ("CND-02", "Argan Repair Conditioner", "Haircare", 24.0),
    ("OIL-03", "Botanical Hair Growth Oil", "Haircare", 36.0),
    ("MSK-04", "Keratin Weekly Mask", "Haircare", 40.0),
    ("SRM-05", "Heat Protectant Mist", "Haircare", 28.0),
    # Travel & Wellness persona (LIP-01 is a low-ticket gateway SKU)
    ("LIP-01", "SPF Lip Balm Duo", "Essentials", 14.0),
    ("HND-02", "Shea Hand Cream", "Essentials", 16.0),
    ("BDY-03", "Exfoliating Body Wash", "Essentials", 24.0),
    ("KIT-04", "Weekend Mini Travel Kit", "Essentials", 45.0),
]

PERSONA_SEQUENCES = [
    ["CLN-01", "SRM-02", "MOI-03", "SPF-04", "EYE-05"],
    ["SHP-01", "CND-02", "OIL-03", "MSK-04", "SRM-05"],
    ["LIP-01", "HND-02", "BDY-03", "KIT-04"],
]


def generate_sample_csv(filepath: str = "sample_orders.csv") -> None:
    random.seed(42)
    product_map = {p[0]: p for p in PRODUCTS}
    rows = []
    order_counter = 1000
    start_day = date(2026, 1, 1)

    for cust_num in range(1, 181):
        customer_id = f"CUST-{cust_num:04d}"
        seq = random.choice(PERSONA_SEQUENCES)
        num_orders = random.choices([1, 2, 3, 4], weights=[25, 35, 25, 15])[0]
        current_day = start_day + timedelta(days=random.randint(0, 120))

        # Order 1 heavily favors the persona's gateway SKU
        bought_history = []
        for order_idx in range(num_orders):
            order_counter += 1
            order_id = f"ORD-{order_counter}"
            if order_idx == 0:
                chosen_skus = [seq[0]] if random.random() < 0.78 else [random.choice(seq[1:])]
                if random.random() < 0.25:
                    chosen_skus.append(random.choice(seq[1:3]))
            else:
                remaining = [s for s in seq if s not in bought_history]
                pool = remaining if remaining else seq[1:]
                k = min(len(pool), random.choices([1, 2], weights=[70, 30])[0])
                chosen_skus = random.sample(pool, k=k)
                # Occasional cross-category purchase
                if random.random() < 0.12:
                    chosen_skus.append(random.choice(["SPF-04", "LIP-01", "HND-02"]))

            chosen_skus = list(dict.fromkeys(chosen_skus))
            bought_history.extend(chosen_skus)

            for sku in chosen_skus:
                _, name, category, price = product_map[sku]
                rows.append(
                    {
                        "order_id": order_id,
                        "customer_id": customer_id,
                        "order_date": current_day.isoformat(),
                        "sku": sku,
                        "product_name": name,
                        "category": category,
                        "price": price,
                        "qty": random.choices([1, 2], weights=[85, 15])[0],
                    }
                )
            current_day += timedelta(days=random.randint(18, 45))

    with open(filepath, "w", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=[
                "order_id",
                "customer_id",
                "order_date",
                "sku",
                "product_name",
                "category",
                "price",
                "qty",
            ],
        )
        writer.writeheader()
        writer.writerows(rows)
    print(f"Generated {len(rows)} order line items in {filepath}")


def load_csv_to_auradb(filepath: str = "sample_orders.csv") -> None:
    products = {}
    customers = set()
    purchased_by = defaultdict(lambda: {"total_qty": 0, "order_count": 0})
    order_skus = defaultdict(set)
    customer_orders = defaultdict(list)

    with open(filepath, newline="") as f:
        for row in csv.DictReader(f):
            sku = row["sku"]
            cid = row["customer_id"]
            oid = row["order_id"]
            qty = int(row["qty"])

            products[sku] = {
                "sku": sku,
                "name": row["product_name"],
                "category": row["category"],
                "price": float(row["price"]),
            }
            customers.add(cid)
            purchased_by[(sku, cid)]["total_qty"] += qty
            purchased_by[(sku, cid)]["order_count"] += 1
            order_skus[(cid, row["order_date"], oid)].add(sku)

    # Group orders chronologically per customer
    for (cid, order_date, oid), skus in order_skus.items():
        customer_orders[cid].append((order_date, oid, skus))

    # Build same-cart pairs and cross-order sequential transitions
    co_purchased = defaultdict(int)
    followed_from = defaultdict(int)

    for cid, orders in customer_orders.items():
        orders.sort(key=lambda x: (x[0], x[1]))
        for _, _, skus in orders:
            for a, b in combinations(sorted(skus), 2):
                co_purchased[(a, b)] += 1

        for idx in range(len(orders) - 1):
            earlier_skus = orders[idx][2]
            later_skus = orders[idx + 1][2]
            for later in later_skus:
                for earlier in earlier_skus:
                    if later != earlier:
                        # Edge points Later -> Earlier so Article Rank rewards the Gateway SKU
                        followed_from[(later, earlier)] += 1

    driver = GraphDatabase.driver(
        os.environ["NEO4J_URI"],
        auth=(os.environ["NEO4J_USERNAME"], os.environ["NEO4J_PASSWORD"]),
    )

    with driver:
        # Reset demo data and enforce indexes
        driver.execute_query("MATCH (n) WHERE n:Product OR n:Customer DETACH DELETE n")
        driver.execute_query(
            "CREATE CONSTRAINT product_sku IF NOT EXISTS FOR (p:Product) REQUIRE p.sku IS UNIQUE"
        )
        driver.execute_query(
            "CREATE CONSTRAINT customer_id IF NOT EXISTS FOR (c:Customer) REQUIRE c.customer_id IS UNIQUE"
        )

        driver.execute_query(
            """
            UNWIND $rows AS row
            MERGE (p:Product {sku: row.sku})
            SET p.name = row.name, p.category = row.category, p.price = row.price
            """,
            rows=list(products.values()),
        )

        driver.execute_query(
            """
            UNWIND $rows AS cid
            MERGE (:Customer {customer_id: cid})
            """,
            rows=list(customers),
        )

        pb_rows = [
            {"sku": sku, "cid": cid, **stats}
            for (sku, cid), stats in purchased_by.items()
        ]
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (p:Product {sku: row.sku}), (c:Customer {customer_id: row.cid})
            MERGE (p)-[r:PURCHASED_BY]->(c)
            SET r.total_qty = row.total_qty, r.order_count = row.order_count
            """,
            rows=pb_rows,
        )

        cp_rows = [
            {"a": a, "b": b, "count": count} for (a, b), count in co_purchased.items()
        ]
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (a:Product {sku: row.a}), (b:Product {sku: row.b})
            MERGE (a)-[r:CO_PURCHASED]->(b)
            SET r.same_cart_orders = row.count
            """,
            rows=cp_rows,
        )

        ff_rows = [
            {"later": later, "earlier": earlier, "transitions": count}
            for (later, earlier), count in followed_from.items()
        ]
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (later:Product {sku: row.later}), (earlier:Product {sku: row.earlier})
            MERGE (later)-[r:FOLLOWED_FROM]->(earlier)
            SET r.transitions = row.transitions
            """,
            rows=ff_rows,
        )

    print(
        f"Loaded {len(products)} products, {len(customers)} customers, "
        f"{len(pb_rows)} purchase edges, and {len(ff_rows)} repeat-order transitions."
    )


if __name__ == "__main__":
    generate_sample_csv()
    load_csv_to_auradb()