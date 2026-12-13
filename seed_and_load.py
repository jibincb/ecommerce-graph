import csv
import os
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
import random
from datetime import date, timedelta

from dotenv import load_dotenv
from neo4j import GraphDatabase

from graph_pipeline import (
    ingest_store_orders,
    parse_orders_csv_text,
)

load_dotenv()

PRODUCTS = [
    # Skincare persona (CLN-01 is the intentional gateway SKU)
    ("CLN-01", "Vitamin C Gel Cleanser", "Skincare", 18.0, 5.4),
    ("SRM-02", "Niacinamide 10% Serum", "Skincare", 34.0, 9.8),
    ("MOI-03", "Ceramide Barrier Cream", "Skincare", 38.0, 11.4),
    ("SPF-04", "Matte Daily SPF 50", "Skincare", 26.0, 7.8),
    ("EYE-05", "Peptide Eye Gel", "Skincare", 32.0, 9.6),
    # Haircare persona (SHP-01 is the intentional gateway SKU)
    ("SHP-01", "Rosemary Scalp Shampoo", "Haircare", 22.0, 6.6),
    ("CND-02", "Argan Repair Conditioner", "Haircare", 24.0, 7.2),
    ("OIL-03", "Botanical Hair Growth Oil", "Haircare", 36.0, 10.5),
    ("MSK-04", "Keratin Weekly Mask", "Haircare", 40.0, 12.0),
    ("SRM-05", "Heat Protectant Mist", "Haircare", 28.0, 8.4),
    # Travel & Wellness persona (LIP-01 is a low-ticket gateway SKU)
    ("LIP-01", "SPF Lip Balm Duo", "Essentials", 14.0, 3.8),
    ("HND-02", "Shea Hand Cream", "Essentials", 16.0, 4.8),
    ("BDY-03", "Exfoliating Body Wash", "Essentials", 24.0, 7.2),
    ("KIT-04", "Weekend Mini Travel Kit", "Essentials", 45.0, 14.5),
]

PERSONA_SEQUENCES = [
    ["CLN-01", "SRM-02", "MOI-03", "SPF-04", "EYE-05"],
    ["SHP-01", "CND-02", "OIL-03", "MSK-04", "SRM-05"],
    ["LIP-01", "HND-02", "BDY-03", "KIT-04"],
]

REPLENISHABLE_SKUS = {"CLN-01", "SRM-02", "SPF-04", "SHP-01", "CND-02", "LIP-01", "HND-02"}


def generate_sample_csv(filepath: str = "sample_orders.csv") -> None:
    random.seed(42)
    product_map = {p[0]: p for p in PRODUCTS}
    rows = []
    order_counter = 1000
    start_day = date(2026, 1, 1)

    for cust_num in range(1, 181):
        customer_id = f"CUST-{cust_num:04d}"
        seq = random.choice(PERSONA_SEQUENCES)
        channel = random.choices(
            ["Meta Ads", "Organic Search", "TikTok Ads", "Influencer", "Email"],
            weights=[35, 25, 20, 12, 8],
        )[0]
        # TikTok & high-discount buyers churn more often; Organic & Meta gateway buyers repeat more
        if channel == "TikTok Ads":
            num_orders = random.choices([1, 2, 3], weights=[55, 35, 10])[0]
            base_discount = random.choice([15, 20, 25])
        elif channel in {"Organic Search", "Email"}:
            num_orders = random.choices([1, 2, 3, 4], weights=[15, 30, 35, 20])[0]
            base_discount = random.choice([0, 0, 10])
        else:
            num_orders = random.choices([1, 2, 3, 4], weights=[25, 35, 25, 15])[0]
            base_discount = random.choice([0, 10, 15])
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

                # Replenishment of earlier consumable SKU
                prior_consumables = [s for s in bought_history if s in REPLENISHABLE_SKUS]
                if prior_consumables and random.random() < 0.22:
                    chosen_skus.append(random.choice(prior_consumables))

                # Occasional cross-category purchase
                if random.random() < 0.12:
                    chosen_skus.append(random.choice(["SPF-04", "LIP-01", "HND-02"]))

            chosen_skus = list(dict.fromkeys(chosen_skus))
            bought_history.extend(chosen_skus)

            for sku in chosen_skus:
                _, name, category, price, unit_cost = product_map[sku]
                is_ret = 1 if (sku == "EYE-05" and random.random() < 0.22) or random.random() < 0.02 else 0
                rating = random.choice([2, 3]) if is_ret else random.choices([4, 5], weights=[30, 70])[0]
                inv_qty = 0 if sku == "MSK-04" else random.randint(18, 120)
                rows.append(
                    {
                        "order_id": order_id,
                        "customer_id": customer_id,
                        "order_date": current_day.isoformat(),
                        "sku": sku,
                        "product_name": name,
                        "category": category,
                        "price": price,
                        "unit_cost": unit_cost,
                        "qty": random.choices([1, 2], weights=[85, 15])[0],
                        "traffic_source": channel,
                        "discount_percent": base_discount if order_idx == 0 else 0,
                        "rating": rating,
                        "is_returned": is_ret,
                        "inventory_qty": inv_qty,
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
                "unit_cost",
                "qty",
                "traffic_source",
                "discount_percent",
                "rating",
                "is_returned",
                "inventory_qty",
            ],
        )
        writer.writeheader()
        writer.writerows(rows)
    print(f"Generated {len(rows)} order line items in {filepath}")


def load_csv_to_auradb(filepath: str = "sample_orders.csv", store_id: str = "default") -> None:
    with open(filepath, newline="") as f:
        csv_text = f.read()

    rows = parse_orders_csv_text(csv_text)

    driver = GraphDatabase.driver(
        os.environ["NEO4J_URI"],
        auth=(os.environ["NEO4J_USERNAME"], os.environ["NEO4J_PASSWORD"]),
    )

    with driver:
        res = ingest_store_orders(driver, rows, store_id=store_id, mode="replace")
        stats = res["stats"]

    print(
        f"Loaded store '{store_id}': {stats['products']} products, {stats['customers']} customers, "
        f"{stats['purchase_edges']} purchase edges, {stats['repeat_transitions']} repeat transitions, "
        f"{stats['reorder_edges']} reorder loops, and {stats['similar_bundles']} bundle edges."
    )


if __name__ == "__main__":
    generate_sample_csv()
    load_csv_to_auradb()
