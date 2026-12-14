"""Generate a rich, realistic 6-month + Month-7 D2C synthesized dataset (CSV & XLSX)."""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta

from graph_pipeline import write_rows_to_xlsx


HEADERS = [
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
    "customer_country",
]

CATALOG = {
    # Skincare (SKN-MINI-01 and SKN-CLN-01 are gateway/upgrade entries)
    "SKN-MINI-01": ("Glow Discovery Mini Kit", "Skincare", 16.0, 4.8, 85),
    "SKN-CLN-01": ("Vitamin C Gel Cleanser", "Skincare", 24.0, 6.5, 110),
    "SKN-SRM-02": ("Niacinamide 10% Brightening Serum", "Skincare", 42.0, 11.2, 92),
    "SKN-CRM-03": ("Ceramide Barrier Repair Cream", "Skincare", 46.0, 12.8, 76),
    "SKN-SPF-04": ("Invisible Daily SPF 50", "Skincare", 30.0, 8.4, 68),
    "SKN-RET-09": ("High-Strength Retinol Peel", "Skincare", 52.0, 15.0, 40),  # Toxic high-return SKU
    # Haircare
    "HAR-SHP-01": ("Rosemary Scalp Shampoo", "Haircare", 24.0, 6.9, 95),
    "HAR-CND-02": ("Argan Repair Conditioner", "Haircare", 26.0, 7.5, 88),
    "HAR-OIL-03": ("Botanical Density Scalp Oil", "Haircare", 38.0, 10.5, 64),
    "HAR-MSK-08": ("Keratin Intensive Mask", "Haircare", 44.0, 12.5, 0),  # Out of stock
    # Supplements
    "SUP-TRIAL-01": ("14-Day Marine Collagen Trial", "Supplements", 19.0, 5.5, 120),
    "SUP-COLL-02": ("30-Day Marine Collagen Tub", "Supplements", 48.0, 13.4, 80),
    "SUP-VIT-03": ("Daily Hair & Skin Gummies", "Supplements", 32.0, 8.8, 105),  # Bridge SKU
    "SUP-MAG-04": ("Deep Sleep Magnesium Complex", "Supplements", 36.0, 9.5, 70),
    # Essentials / Bridge
    "ESS-LIP-01": ("Peptide Lip Barrier Duo", "Essentials", 16.0, 4.2, 140),  # Cross-category Bridge
    "ESS-BDY-02": ("Eucalyptus Exfoliating Wash", "Essentials", 26.0, 7.2, 90),
}

PERSONAS = [
    ["SKN-MINI-01", "SKN-CLN-01", "SKN-SRM-02", "SKN-CRM-03", "SKN-SPF-04"],
    ["HAR-SHP-01", "HAR-CND-02", "HAR-OIL-03", "HAR-MSK-08"],
    ["SUP-TRIAL-01", "SUP-COLL-02", "SUP-VIT-03", "SUP-MAG-04"],
]

REPLENISHABLES = {"SKN-CLN-01", "SKN-SRM-02", "SKN-SPF-04", "HAR-SHP-01", "SUP-COLL-02", "SUP-VIT-03", "ESS-LIP-01"}


def _build_line(order_id: str, cid: str, odate: date, sku: str, channel: str, disc: int, country: str) -> list:
    name, cat, price, cost, stock = CATALOG[sku]
    qty = random.choices([1, 2], weights=[85, 15])[0]
    is_ret = 1 if (sku == "SKN-RET-09" and random.random() < 0.28) or random.random() < 0.015 else 0
    if is_ret:
        rating = random.choice([1, 2, 2, 3])
    elif sku == "SKN-RET-09":
        rating = random.choice([2, 3, 3, 4])
    else:
        rating = random.choices([4, 5], weights=[28, 72])[0]

    return [
        order_id,
        cid,
        odate.isoformat(),
        sku,
        name,
        cat,
        price,
        cost,
        qty,
        channel,
        disc,
        rating,
        is_ret,
        stock,
        country,
    ]


def generate_datasets() -> None:
    random.seed(2026)
    base_rows: list[list] = []
    append_rows: list[list] = []

    order_seq = 10000
    h1_start = date(2026, 1, 1)
    h1_end = date(2026, 6, 30)

    customer_profiles = []
    for i in range(1, 361):
        cid = f"D2C-{i:04d}"
        seq = random.choice(PERSONAS)
        channel = random.choices(
            ["Meta Ads", "Organic Search", "TikTok Ads", "Influencer", "Email"],
            weights=[34, 24, 22, 12, 8],
        )[0]
        country = random.choices(["US", "CA", "UK", "AU"], weights=[68, 14, 12, 6])[0]

        if channel == "TikTok Ads":
            num_orders = random.choices([1, 2, 3], weights=[58, 32, 10])[0]
            first_disc = random.choice([20, 25, 30])
        elif channel in {"Organic Search", "Email"}:
            num_orders = random.choices([1, 2, 3, 4], weights=[14, 28, 36, 22])[0]
            first_disc = random.choice([0, 0, 10])
        else:
            num_orders = random.choices([1, 2, 3, 4], weights=[24, 34, 26, 16])[0]
            first_disc = random.choice([0, 10, 15])

        cur_day = h1_start + timedelta(days=random.randint(0, 150))
        bought: list[str] = []
        last_order_id = ""

        for ord_idx in range(num_orders):
            if cur_day > h1_end:
                break
            order_seq += 1
            oid = f"SHP-{order_seq}"
            last_order_id = oid
            if ord_idx == 0:
                chosen = [seq[0]] if random.random() < 0.72 else [seq[1]]
                if random.random() < 0.22:
                    chosen.append("ESS-LIP-01")
            else:
                remaining = [s for s in seq if s not in bought]
                pool = remaining or seq[1:]
                k = min(len(pool), random.choices([1, 2], weights=[72, 28])[0])
                chosen = random.sample(pool, k=k)
                prior_refills = [s for s in bought if s in REPLENISHABLES]
                if prior_refills and random.random() < 0.28:
                    chosen.append(random.choice(prior_refills))
                if random.random() < 0.16:
                    chosen.append(random.choice(["ESS-LIP-01", "SUP-VIT-03", "ESS-BDY-02"]))
                if seq[0] == "SKN-MINI-01" and random.random() < 0.12:
                    chosen.append("SKN-RET-09")

            chosen = list(dict.fromkeys(chosen))
            bought.extend(chosen)
            disc = first_disc if ord_idx == 0 else random.choice([0, 0, 10])
            for sku in chosen:
                base_rows.append(_build_line(oid, cid, cur_day, sku, channel, disc, country))
            cur_day += timedelta(days=random.randint(20, 42))

        customer_profiles.append((cid, seq, channel, country, bought, last_order_id))

    # Build Month-7 incremental CSV (overlapping last 5 rows + 75 new July orders)
    for row in base_rows[-5:]:
        append_rows.append(list(row))

    july_start = date(2026, 7, 1)
    for cid, seq, channel, country, bought, _ in random.sample(customer_profiles, 65):
        order_seq += 1
        oid = f"SHP-{order_seq}"
        oday = july_start + timedelta(days=random.randint(0, 29))
        pool = [s for s in seq if s not in bought] or [s for s in seq if s in REPLENISHABLES] or seq
        chosen = random.sample(pool, k=min(len(pool), random.choice([1, 2])))
        for sku in chosen:
            append_rows.append(_build_line(oid, cid, oday, sku, channel, 0, country))

    for j in range(1, 21):
        order_seq += 1
        cid = f"D2C-0{400 + j}"
        oid = f"SHP-{order_seq}"
        oday = july_start + timedelta(days=random.randint(0, 29))
        seq = random.choice(PERSONAS)
        append_rows.append(_build_line(oid, cid, oday, seq[0], "Meta Ads", 10, "US"))

    with open("synthesized_d2c_orders.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEADERS)
        w.writerows(base_rows)

    write_rows_to_xlsx("synthesized_d2c_orders.xlsx", HEADERS, base_rows)

    with open("synthesized_d2c_month7_append.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEADERS)
        w.writerows(append_rows)

    print(
        f"Generated synthesized_d2c_orders.csv & .xlsx ({len(base_rows)} rows) "
        f"and synthesized_d2c_month7_append.csv ({len(append_rows)} rows)."
    )


if __name__ == "__main__":
    generate_datasets()
