"""Generate realistic messy Shopify-style .xlsx and .csv order spreadsheets for upload testing."""

import csv
import random
from datetime import datetime, timedelta

from graph_pipeline import write_rows_to_xlsx


SHOPIFY_HEADERS = [
    "Name",
    "Email",
    "Financial Status",
    "Created at",
    "Lineitem quantity",
    "Lineitem name",
    "Lineitem price",
    "Lineitem sku",
    "Vendor",
    "Cancelled at",
]

CATALOG = {
    "CLN-01": ("Vitamin C Gel Cleanser", "GlowLab Skincare", 18.0),
    "SRM-02": ("Niacinamide 10% Serum", "GlowLab Skincare", 34.0),
    "MOI-03": ("Ceramide Barrier Cream", "GlowLab Skincare", 38.0),
    "SPF-04": ("Matte Daily SPF 50", "GlowLab Skincare", 26.0),
    "SHP-01": ("Rosemary Scalp Shampoo", "RootCare Hair", 22.0),
    "CND-02": ("Argan Repair Conditioner", "RootCare Hair", 24.0),
    "OIL-03": ("Botanical Hair Growth Oil", "RootCare Hair", 36.0),
    "LIP-01": ("SPF Lip Balm Duo", "Daily Essentials", 14.0),
    "HND-02": ("Shea Hand Cream", "Daily Essentials", 16.0),
    "KIT-04": ("Weekend Mini Travel Kit", "Daily Essentials", 45.0),
}

JOURNEYS = [
    ["CLN-01", "SRM-02", "MOI-03", "SPF-04"],
    ["SHP-01", "CND-02", "OIL-03"],
    ["LIP-01", "HND-02", "KIT-04"],
]


def build_shopify_rows() -> list[list]:
    random.seed(99)
    rows: list[list] = []
    order_num = 5000
    base_dt = datetime(2026, 1, 5, 9, 30)

    for idx in range(1, 91):
        email = f"buyer{idx:03d}@example-store.com"
        seq = random.choice(JOURNEYS)
        num_orders = random.choices([1, 2, 3], weights=[25, 45, 30])[0]
        dt = base_dt + timedelta(days=random.randint(0, 90), hours=random.randint(0, 10))
        bought: list[str] = []

        for ord_i in range(num_orders):
            order_num += 1
            order_name = f"#{order_num}"
            if ord_i == 0:
                skus = [seq[0]] if random.random() < 0.8 else [seq[1]]
                if random.random() < 0.25:
                    skus.append(seq[1])
            else:
                remaining = [s for s in seq if s not in bought]
                pool = remaining or [seq[0]]
                skus = random.sample(pool, k=min(len(pool), random.choice([1, 2])))
                if random.random() < 0.25 and seq[0] in bought:
                    skus.append(seq[0])

            skus = list(dict.fromkeys(skus))
            bought.extend(skus)

            # Mix Shopify timestamp formats and MM/DD/YYYY to exercise flexible parsing
            created_str = (
                dt.strftime("%Y-%m-%d %H:%M:%S -0500")
                if ord_i % 2 == 0
                else dt.strftime("%m/%d/%Y %H:%M")
            )

            for line_i, sku in enumerate(skus):
                name, vendor, price = CATALOG[sku]
                qty = random.choices([1, 2], weights=[85, 15])[0]
                rows.append(
                    [
                        order_name,
                        email if line_i == 0 else "",  # Shopify leaves Email blank on line 2+
                        "paid",
                        created_str if line_i == 0 else "",
                        qty,
                        name,
                        f"${price:.2f}",
                        sku,
                        vendor,
                        "",
                    ]
                )
            dt += timedelta(days=random.randint(20, 40))

    # Add two cancelled / refunded rows to confirm automatic skip handling
    rows.append(
        [
            "#5998",
            "refunded@example-store.com",
            "refunded",
            "2026-03-01 11:00:00 -0500",
            1,
            "Vitamin C Gel Cleanser",
            "$18.00",
            "CLN-01",
            "GlowLab Skincare",
            "",
        ]
    )
    rows.append(
        [
            "#5999",
            "cancelled@example-store.com",
            "voided",
            "2026-03-02 12:15:00 -0500",
            1,
            "Rosemary Scalp Shampoo",
            "$22.00",
            "SHP-01",
            "RootCare Hair",
            "2026-03-02 12:20:00 -0500",
        ]
    )
    return rows


def main() -> None:
    rows = build_shopify_rows()
    write_rows_to_xlsx("sample_shopify_orders.xlsx", SHOPIFY_HEADERS, rows)
    with open("sample_shopify_orders.csv", "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(SHOPIFY_HEADERS)
        writer.writerows(rows)
    print(f"Generated sample_shopify_orders.xlsx and sample_shopify_orders.csv ({len(rows)} rows).")


if __name__ == "__main__":
    main()
