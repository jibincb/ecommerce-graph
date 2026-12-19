"""Shared CSV/XLSX ingestion, graph construction, local GDS-compatible analytics, and Neo4j persistence."""

from __future__ import annotations

import csv
import io
import re
import statistics
import zipfile
from collections import Counter, defaultdict, deque
from datetime import date, datetime, timedelta
from itertools import combinations
from typing import Any
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape


DEFAULT_COST_RATIO = 0.35
EMPIRICAL_BAYES_PRIOR_WEIGHT = 10

NON_MERCHANDISE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "shipping_protection",
        re.compile(
            r"\b(shipping\s+protection|package\s+protection|order\s+protection|route\s+package|route\s+shipping|navidium|corso\s+green|seel\s+worry|shipping\s+insurance|delivery\s+guarantee|carbon\s+offset)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "gift_card",
        re.compile(
            r"\b(gift\s*card|e-?gift|digital\s+gift|store\s+credit|gift\s+certificate|voucher)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "tip_or_fee",
        re.compile(
            r"\b(tip|gratuity|donation|charity|handling\s+fee|rush\s+processing|priority\s+processing|gift\s+wrap|gift\s+note|packaging\s+fee)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "free_sample_or_gwp",
        re.compile(
            r"\b(free\s+gift|gift\s+with\s+purchase|gwp|free\s+sample|promo\s+insert|packing\s+slip)\b",
            re.IGNORECASE,
        ),
    ),
)

SUBSCRIPTION_TEXT_RE = re.compile(
    r"\b(subscription|recurring\s+order|subscription\s+recurring|recharge|skio|stay\s+ai|smartrr|loop\s+subscription|auto[\s-]?renew|auto[\s-]?ship|subscribe\s*&\s*save|every\s+\d+\s+(day|days|week|weeks|month|months))\b",
    re.IGNORECASE,
)

COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "order_id": (
        "order_id",
        "order id",
        "order",
        "name",
        "order number",
        "order_number",
        "order no",
        "order #",
        "invoiceno",
        "invoice_no",
        "invoice no",
        "invoice",
        "transaction_id",
        "transaction id",
        "receipt no",
        "bill no",
        "id",
    ),
    "customer_id": (
        "customer_id",
        "customer id",
        "customerid",
        "email",
        "customer email",
        "customer_email",
        "billing email",
        "buyer email",
        "buyer_id",
        "user_id",
        "client_id",
        "customer phone",
        "billing phone",
        "phone",
        "mobile",
        "customer name",
        "billing name",
    ),
    "order_date": (
        "order_date",
        "order date",
        "created at",
        "created_at",
        "paid at",
        "paid_at",
        "invoicedate",
        "invoice_date",
        "invoice date",
        "date",
        "purchase_date",
        "purchase date",
        "purchased_at",
        "order created",
        "order created at",
        "completed date",
        "sale date",
        "order timestamp",
        "timestamp",
    ),
    "sku": (
        "sku",
        "lineitem sku",
        "lineitem_sku",
        "variant sku",
        "product_sku",
        "product sku",
        "item_sku",
        "item sku",
        "stockcode",
        "stock_code",
        "stock code",
        "product_id",
        "product id",
        "item code",
        "product code",
        "merchant sku",
        "barcode",
    ),
    "product_name": (
        "product_name",
        "product name",
        "lineitem name",
        "lineitem_name",
        "lineitem title",
        "item_name",
        "item name",
        "item title",
        "product title",
        "sku name",
        "description",
        "title",
        "product",
    ),
    "category": (
        "category",
        "product_category",
        "product category",
        "product type",
        "product_type",
        "vendor",
        "brand",
        "collection",
        "type",
        "department",
    ),
    "price": (
        "price",
        "lineitem price",
        "lineitem_price",
        "product_price",
        "product price",
        "discounted_price",
        "discounted price",
        "unitprice",
        "unit_price",
        "unit price",
        "item_price",
        "item price",
        "item cost",
        "sale_price",
        "sale price",
        "selling_price",
        "selling price",
        "unit selling price",
        "net price",
        "mrp",
        "rate",
        "amount",
    ),
    "unit_cost": (
        "unit_cost",
        "unit cost",
        "cost",
        "cogs",
        "unit cogs",
        "cost_per_item",
        "cost per item",
        "cost price",
        "landing cost",
        "purchase price",
    ),
    "profit": (
        "profit",
        "net_profit",
        "net profit",
        "margin_amount",
        "margin amount",
    ),
    "qty": (
        "qty",
        "quantity",
        "lineitem quantity",
        "lineitem_quantity",
        "lineitem qty",
        "item quantity",
        "order quantity",
        "ordered qty",
        "sold qty",
        "units",
        "count",
    ),
    "status": (
        "financial status",
        "financial_status",
        "order status",
        "order_status",
        "status",
        "payment status",
    ),
    "cancelled_at": (
        "cancelled at",
        "cancelled_at",
        "canceled_at",
        "canceled at",
    ),
    "is_returned": (
        "is_returned",
        "returned",
        "return_flag",
        "return flag",
    ),
    "traffic_source": (
        "traffic_source",
        "traffic source",
        "utm_source",
        "utm source",
        "acquisition_channel",
        "acquisition channel",
        "marketing channel",
        "sales channel",
        "referring site",
        "source name",
        "channel",
        "source",
    ),
    "discount_percent": (
        "discount_percent",
        "discount percent",
        "discount_pct",
        "discount pct",
        "discount %",
        "promo_discount",
        "promo discount",
        "discount",
    ),
    "discount_amount": (
        "discount amount",
        "discount_amount",
        "lineitem discount",
        "lineitem_discount",
        "total discount",
        "coupon amount",
        "promo amount",
    ),
    "rating": (
        "rating",
        "review_rating",
        "review rating",
        "stars",
    ),
    "inventory_qty": (
        "inventory_qty",
        "inventory qty",
        "inventory",
        "stock",
        "stock_on_hand",
        "stock on hand",
        "qty_available",
        "qty available",
    ),
    "customer_country": (
        "customer_country",
        "customer country",
        "shipping country",
        "billing country",
        "country",
        "region",
    ),
    "is_subscription": (
        "is_subscription",
        "subscription",
        "selling plan",
        "selling_plan",
        "selling plan name",
        "selling_plan_name",
        "order_type",
        "order type",
        "recurring",
        "autoship",
    ),
    "order_tags": (
        "tags",
        "order tags",
        "order_tags",
        "lineitem properties",
        "lineitem_properties",
    ),
}

# Ordered fuzzy keyword hints for messy custom merchant spreadsheets
FUZZY_HEADER_RULES: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("order_id", ("order id", "order no", "order num", "invoice no", "invoice id", "receipt"), ("date", "status", "total", "qty", "tag", "type")),
    ("customer_id", ("email", "customer id", "buyer id", "client id", "phone", "mobile"), ("shipping", "store", "support")),
    ("order_date", ("order date", "created at", "paid at", "invoice date", "purchase date", "sale date", "timestamp"), ("cancel", "refund", "birth", "updated")),
    ("sku", ("sku", "stock code", "product code", "item code", "article code", "barcode"), ("name", "title")),
    ("product_name", ("product name", "lineitem name", "item name", "product title", "item title", "description"), ("category", "code", "id")),
    ("price", ("unit price", "lineitem price", "sale price", "selling price", "item price", "product price", "mrp", "price"), ("compare", "cost", "total", "tax", "shipping", "discount")),
    ("qty", ("quantity", "qty", "units"), ("inventory", "stock", "available", "refund")),
    ("unit_cost", ("unit cost", "cogs", "cost per", "cost price", "landing cost"), ("shipping", "item cost")),
    ("category", ("category", "product type", "vendor", "department", "collection"), ()),
    ("traffic_source", ("utm", "traffic", "channel", "referring", "acquisition"), ()),
    ("discount_amount", ("discount amount", "total discount", "coupon amount"), ("%", "pct", "percent")),
    ("discount_percent", ("discount %", "discount pct", "discount percent", "promo %"), ("amount",)),
    ("customer_country", ("country",), ("code",)),
)


def _detect_non_merchandise_reason(
    sku: str,
    product_name: str,
    category: str,
    price: float,
) -> str | None:
    """Return a non-merchandise reason code if the line item is a freebie, gift card, shipping protection, or fee."""
    if price <= 0:
        return "zero_price_freebie"
    combined = f"{sku} {product_name} {category}"
    for reason, pattern in NON_MERCHANDISE_PATTERNS:
        if pattern.search(combined):
            return reason
    return None


def _detect_subscription_row(
    raw_flag: str,
    raw_tags: str,
    product_name: str,
    sku: str,
) -> bool:
    """Detect whether an order line item came from an auto-renew subscription plan."""
    val = (raw_flag or "").strip().lower()
    if val:
        if val in {"1", "true", "yes", "y", "subscription", "recurring", "autoship", "auto-renew", "autorenew"}:
            return True
        if val in {"0", "false", "no", "n", "one-time", "onetime", "one_time", "standard"}:
            return False
        if any(tok in val for tok in ("every", "month", "week", "day", "deliver", "plan", "sub", "recurr", "auto")):
            return True
    combined = f"{raw_tags} {product_name} {sku}"
    return bool(SUBSCRIPTION_TEXT_RE.search(combined))


def _normalize_header(name: str) -> str:
    cleaned = re.sub(r"\([^)]*\)", " ", name.strip().lower().lstrip("\ufeff"))
    return re.sub(r"[\s_\-\./#]+", " ", cleaned).strip()


def detect_csv_platform(fieldnames: list[str]) -> str:
    """Identify the likely e-commerce export platform from CSV headers."""
    norms = {_normalize_header(col) for col in fieldnames if col and col.strip()}
    shopify_signals = {"lineitem name", "lineitem price", "lineitem quantity", "lineitem sku", "financial status"}
    if len(norms & shopify_signals) >= 2:
        return "shopify"
    woo_signals = {"billing email", "item name", "order number", "item cost", "order status"}
    if len(norms & woo_signals) >= 2:
        return "woocommerce"
    kaggle_signals = {"invoiceno", "stockcode", "invoicedate", "unitprice", "customerid"}
    if len(norms & kaggle_signals) >= 3:
        return "kaggle_retail"
    return "custom"


def infer_column_mapping(
    fieldnames: list[str],
    explicit_mapping: dict[str, str] | None = None,
) -> dict[str, str]:
    """Resolve canonical field -> CSV header name using explicit mapping, aliases, and fuzzy fallback."""
    normalized_to_actual: dict[str, str] = {}
    for col in fieldnames:
        if col and col.strip():
            normalized_to_actual[_normalize_header(col)] = col

    mapping: dict[str, str] = {}
    used_cols: set[str] = set()

    if explicit_mapping:
        for canonical, target_col in explicit_mapping.items():
            if not target_col:
                continue
            norm = _normalize_header(target_col)
            if target_col in fieldnames:
                mapping[canonical] = target_col
                used_cols.add(target_col)
            elif norm in normalized_to_actual:
                mapping[canonical] = normalized_to_actual[norm]
                used_cols.add(normalized_to_actual[norm])

    for canonical, aliases in COLUMN_ALIASES.items():
        if canonical in mapping:
            continue
        for alias in aliases:
            norm_alias = _normalize_header(alias)
            actual = normalized_to_actual.get(norm_alias)
            if actual and actual not in used_cols:
                mapping[canonical] = actual
                used_cols.add(actual)
                break

    # Fuzzy substring pass for custom merchant headers not matched by exact alias
    for canonical, include_terms, exclude_terms in FUZZY_HEADER_RULES:
        if canonical in mapping:
            continue
        for norm_col, actual in normalized_to_actual.items():
            if actual in used_cols:
                continue
            if any(ex in norm_col for ex in exclude_terms):
                continue
            if any(term in norm_col for term in include_terms):
                mapping[canonical] = actual
                used_cols.add(actual)
                break

    return mapping


def _parse_flexible_date(value: str) -> date:
    raw = str(value or "").strip()
    if not raw:
        raise ValueError("Empty date")

    # Handle Excel serial day numbers (e.g. 46023 or 46023.5)
    if re.fullmatch(r"\d{5}(\.\d+)?", raw):
        serial = int(float(raw))
        return date(1899, 12, 30) + timedelta(days=serial)

    # ISO date / timestamp prefix (2026-01-10, 2026-01-10T14:22:00Z, 2026-01-10 14:22:00 +0530)
    iso_match = re.match(r"^(\d{4}-\d{2}-\d{2})", raw)
    if iso_match:
        return date.fromisoformat(iso_match.group(1))

    # Strip trailing timezone offset cleanly
    cleaned = re.sub(r"\s+[+-]\d{2}:?\d{2}$", "", raw).strip()
    for fmt in (
        "%m/%d/%Y",
        "%m/%d/%Y %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%y",
        "%m/%d/%y %H:%M",
        "%d/%m/%Y",
        "%d/%m/%Y %H:%M",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%y",
        "%d-%m-%Y",
        "%d-%m-%Y %H:%M",
        "%d-%m-%Y %H:%M:%S",
        "%d.%m.%Y",
        "%d-%b-%Y",
        "%d-%b-%y",
        "%Y/%m/%d",
        "%Y/%m/%d %H:%M:%S",
        "%b %d, %Y",
        "%d %b %Y",
    ):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue

    raise ValueError(f"Unrecognized date format: '{raw}'")


def _parse_money(value: Any, default: float = 0.0) -> float:
    if value is None:
        return default
    s = str(value).strip()
    if not s:
        return default
    cleaned = re.sub(r"[^\d.\-]", "", s)
    if not cleaned or cleaned in {"-", "."}:
        return default
    return float(cleaned)


def _safe_int(value: Any, default: int = 1) -> int:
    if value is None or str(value).strip() == "":
        return default
    cleaned = re.sub(r"[^\d.\-]", "", str(value).strip())
    if not cleaned:
        return default
    return int(float(cleaned))


def _slug_sku(product_name: str) -> str:
    tokens = re.sub(r"[^A-Za-z0-9]+", "-", product_name.strip().upper()).strip("-")
    return (tokens[:16] or "SKU-ITEM")


def _sniff_delimiter(sample: str) -> str:
    try:
        dialect = csv.Sniffer().sniff(sample[:4096], delimiters=",;\t|")
        return dialect.delimiter
    except csv.Error:
        return ","


CANCELLED_STATUSES = {
    "refunded",
    "voided",
    "cancelled",
    "canceled",
    "failed",
    "wc-refunded",
    "wc-cancelled",
    "wc-canceled",
    "wc-failed",
}


def parse_orders_csv_text(
    csv_text: str,
    column_mapping: dict[str, str] | None = None,
    return_stats: bool = False,
    exclude_non_merchandise: bool = True,
) -> list[dict[str, Any]] | tuple[list[dict[str, Any]], dict[str, Any]]:
    """Parse CSV text with flexible headers, currency formatting, data hygiene, and subscription detection."""
    cleaned_text = csv_text.lstrip("\ufeff").strip()
    if not cleaned_text:
        raise ValueError("CSV file is empty or missing a header row.")

    delimiter = _sniff_delimiter(cleaned_text)
    reader = csv.DictReader(io.StringIO(cleaned_text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError("CSV file is empty or missing a header row.")

    fieldnames = [f for f in reader.fieldnames if f is not None]
    mapping = infer_column_mapping(fieldnames, column_mapping)
    detected_platform = detect_csv_platform(fieldnames)

    required = {"order_id", "customer_id", "order_date", "price", "qty"}
    missing = required - set(mapping.keys())
    if "product_name" not in mapping and "sku" not in mapping:
        missing.add("sku or product_name")
    if missing:
        raise ValueError(
            f"Could not match required columns ({', '.join(sorted(missing))}). "
            f"Found headers: {', '.join(fieldnames)}"
        )

    rows: list[dict[str, Any]] = []
    skipped_rows = 0
    excluded_non_merchandise_rows = 0
    non_merchandise_breakdown: dict[str, int] = defaultdict(int)
    subscription_rows_detected = 0
    order_defaults: dict[str, dict[str, Any]] = {}

    for raw in reader:
        get_val = lambda key: (raw.get(mapping[key]) or "").strip() if key in mapping else ""

        order_id = get_val("order_id")
        if not order_id:
            skipped_rows += 1
            continue

        prev = order_defaults.get(order_id)
        status = (get_val("status") or (prev["status"] if prev else "")).lower()
        cancelled_at = get_val("cancelled_at") or (prev["cancelled_at"] if prev else "")
        customer_id = get_val("customer_id") or (prev["customer_id"] if prev else "")
        raw_date = get_val("order_date") or (prev["order_date"] if prev else "")
        traffic_source = get_val("traffic_source") or (prev["traffic_source"] if prev else "")
        customer_country = get_val("customer_country") or (prev["customer_country"] if prev else "")
        order_tags = get_val("order_tags") or (prev["order_tags"] if prev else "")

        order_defaults[order_id] = {
            "customer_id": customer_id,
            "order_date": raw_date,
            "status": status,
            "cancelled_at": cancelled_at,
            "traffic_source": traffic_source,
            "customer_country": customer_country,
            "order_tags": order_tags,
        }

        if cancelled_at or status in CANCELLED_STATUSES:
            skipped_rows += 1
            continue
        is_returned = get_val("is_returned").lower() in {"1", "true", "yes", "y"}

        if not customer_id:
            customer_id = f"GUEST-{order_id}"

        category = get_val("category") or "General"
        product_name = get_val("product_name")
        sku = get_val("sku").upper() or (_slug_sku(product_name) if product_name else "")
        if not sku:
            skipped_rows += 1
            continue
        if not product_name:
            product_name = f"{category} ({sku})" if category != "General" else sku

        try:
            qty = _safe_int(get_val("qty"), 1)
            if qty <= 0:
                skipped_rows += 1
                continue
            parsed_date = _parse_flexible_date(raw_date)
            price = _parse_money(get_val("price"), 0.0)
        except ValueError:
            skipped_rows += 1
            continue

        if exclude_non_merchandise:
            non_merch_reason = _detect_non_merchandise_reason(sku, product_name, category, price)
            if non_merch_reason:
                excluded_non_merchandise_rows += 1
                non_merchandise_breakdown[non_merch_reason] += 1
                continue

        is_subscription = _detect_subscription_row(
            get_val("is_subscription"),
            order_tags,
            product_name,
            sku,
        )
        if is_subscription:
            subscription_rows_detected += 1

        raw_cost = get_val("unit_cost")
        raw_profit = get_val("profit")
        if raw_cost != "":
            cost_estimated = False
            cost = _parse_money(raw_cost, 0.0)
        elif raw_profit != "":
            cost_estimated = False
            profit_val = _parse_money(raw_profit, 0.0)
            cost = max(0.0, round(price - (profit_val / qty), 2))
        else:
            cost_estimated = True
            cost = round(price * DEFAULT_COST_RATIO, 2)

        raw_discount = get_val("discount_percent")
        raw_discount_amt = get_val("discount_amount")
        if raw_discount != "":
            discount_pct = round(_parse_money(raw_discount, 0.0), 2)
        elif raw_discount_amt != "" and price > 0:
            disc_amt = max(0.0, _parse_money(raw_discount_amt, 0.0))
            line_gross = price * qty
            discount_pct = round(min(100.0, (disc_amt / line_gross) * 100.0), 2) if line_gross > 0 else 0.0
        else:
            discount_pct = 0.0
        raw_rating = get_val("rating")
        rating = round(_parse_money(raw_rating, 0.0), 2) if raw_rating != "" else None
        raw_inv = get_val("inventory_qty")
        inventory_qty = _safe_int(raw_inv, 0) if raw_inv != "" else None

        rows.append(
            {
                "order_id": order_id,
                "customer_id": customer_id,
                "order_date": parsed_date.isoformat(),
                "sku": sku,
                "product_name": product_name,
                "category": category,
                "price": round(price, 2),
                "cost": round(cost, 2),
                "cost_estimated": cost_estimated,
                "qty": qty,
                "is_returned": is_returned,
                "is_subscription": is_subscription,
                "traffic_source": traffic_source or "Direct / Unknown",
                "discount_percent": discount_pct,
                "rating": rating,
                "inventory_qty": inventory_qty,
                "customer_country": customer_country,
            }
        )

    if not rows:
        raise ValueError("No valid order rows remained after parsing (check date, SKU, and quantity columns).")

    if return_stats:
        return rows, {
            "skipped_rows": skipped_rows,
            "excluded_non_merchandise_rows": excluded_non_merchandise_rows,
            "non_merchandise_breakdown": dict(non_merchandise_breakdown),
            "subscription_rows_detected": subscription_rows_detected,
            "applied_mapping": mapping,
            "detected_platform": detected_platform,
        }
    return rows


def _col_letters_to_index(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def parse_xlsx_bytes_to_csv_text(xlsx_bytes: bytes) -> str:
    """Convert the first worksheet of an .xlsx file into UTF-8 CSV text using stdlib only."""
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as zf:
        names = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [
                        t.text or ""
                        for t in si.iter()
                        if t.tag.endswith("}t") or t.tag == "t"
                    ]
                    shared_strings.append("".join(parts))

        sheet_path = "xl/worksheets/sheet1.xml"
        if sheet_path not in names:
            candidates = sorted(n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
            if not candidates:
                raise ValueError("Excel workbook contains no worksheets.")
            sheet_path = candidates[0]

        sheet_root = ET.fromstring(zf.read(sheet_path))
        table_rows: list[list[str]] = []
        max_cols = 0

        for row_el in sheet_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_vals: dict[int, str] = {}
            seq_idx = 0
            for cell in row_el:
                if not (cell.tag.endswith("}c") or cell.tag == "c"):
                    continue
                ref = cell.attrib.get("r", "")
                col_idx = _col_letters_to_index(ref) if ref else seq_idx
                seq_idx = col_idx + 1
                ctype = cell.attrib.get("t", "")

                val = ""
                if ctype == "inlineStr":
                    val = "".join(
                        t.text or ""
                        for t in cell.iter()
                        if t.tag.endswith("}t") or t.tag == "t"
                    )
                else:
                    v_el = next(
                        (ch for ch in cell if ch.tag.endswith("}v") or ch.tag == "v"),
                        None,
                    )
                    if v_el is not None and v_el.text is not None:
                        if ctype == "s":
                            s_idx = int(v_el.text)
                            val = shared_strings[s_idx] if s_idx < len(shared_strings) else ""
                        else:
                            val = v_el.text
                row_vals[col_idx] = val
                max_cols = max(max_cols, col_idx + 1)

            if row_vals:
                dense = [row_vals.get(i, "") for i in range(max_cols)]
                if any(cell.strip() for cell in dense):
                    table_rows.append(dense)

    if not table_rows:
        raise ValueError("Excel worksheet is empty.")

    buf = io.StringIO()
    writer = csv.writer(buf)
    for r in table_rows:
        padded = r + [""] * (max_cols - len(r))
        writer.writerow(padded)
    return buf.getvalue()


def _index_to_col_letters(idx: int) -> str:
    letters = []
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters.append(chr(ord("A") + rem))
    return "".join(reversed(letters))


def write_rows_to_xlsx(filepath: str, headers: list[str], rows: list[list[Any]]) -> None:
    """Write a minimal valid .xlsx workbook using stdlib zipfile so Excel/Sheets open it cleanly."""
    all_rows = [headers] + rows
    sheet_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        "<sheetData>",
    ]
    for r_idx, row in enumerate(all_rows, start=1):
        sheet_lines.append(f'<row r="{r_idx}">')
        for c_idx, val in enumerate(row):
            ref = f"{_index_to_col_letters(c_idx)}{r_idx}"
            if isinstance(val, (int, float)) and not isinstance(val, bool) and r_idx > 1:
                sheet_lines.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                text = xml_escape("" if val is None else str(val))
                sheet_lines.append(f'<c r="{ref}" t="inlineStr"><is><t>{text}</t></is></c>')
        sheet_lines.append("</row>")
    sheet_lines.append("</sheetData></worksheet>")

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )

    with zipfile.ZipFile(filepath, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", workbook)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        zf.writestr("xl/worksheets/sheet1.xml", "".join(sheet_lines))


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
    returned_by: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"returns": 0, "total_qty": 0}
    )
    prod_quality: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"total_lines": 0, "returns": 0, "ratings": [], "inventory_qty": None, "sales": []}
    )
    cust_meta: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "discounts": [],
            "returns": 0,
            "country": "",
            "first_channel": "",
            "first_date": None,
            "last_date": None,
            "first_sku": "",
        }
    )

    min_order_date: date | None = None
    max_order_date: date | None = None

    for row in rows:
        sku = row["sku"].upper()
        cid = row["customer_id"]
        oid = row["order_id"]
        odate = date.fromisoformat(row["order_date"])
        qty = int(row["qty"])
        price = float(row["price"])
        cost = float(row.get("cost", round(price * DEFAULT_COST_RATIO, 2)))
        margin = round(price - cost, 2)
        margin_pct = round((margin / price), 4) if price > 0 else 0.0
        is_ret = bool(row.get("is_returned", False))

        if min_order_date is None or odate < min_order_date:
            min_order_date = odate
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

        pq = prod_quality[sku]
        pq["total_lines"] += 1
        if not is_ret:
            pq["sales"].append((odate, qty))
        if row.get("rating") is not None:
            pq["ratings"].append(float(row["rating"]))
        if row.get("inventory_qty") is not None:
            pq["inventory_qty"] = int(row["inventory_qty"])

        cm = cust_meta[cid]
        cm["discounts"].append(float(row.get("discount_percent") or 0.0))
        if row.get("customer_country"):
            cm["country"] = row["customer_country"]
        if not cm["first_channel"]:
            cm["first_channel"] = row.get("traffic_source") or "Direct / Unknown"
        if not cm["first_sku"]:
            cm["first_sku"] = sku
        if cm["first_date"] is None or odate < cm["first_date"]:
            cm["first_date"] = odate
        if cm["last_date"] is None or odate > cm["last_date"]:
            cm["last_date"] = odate

        if is_ret:
            pq["returns"] += 1
            cm["returns"] += 1
            rb = returned_by[(sku, cid)]
            rb["returns"] += 1
            rb["total_qty"] += qty
            continue

        pb = purchased_by[(sku, cid)]
        pb["total_qty"] += qty
        pb["total_spend"] = round(pb["total_spend"] + price * qty, 2)
        pb["_orders"].add(oid)
        pb["order_count"] = len(pb["_orders"])

        customers_orders[cid][(odate.isoformat(), oid)].append(
            {
                "sku": sku,
                "qty": qty,
                "price": price,
                "margin": margin,
                "is_subscription": bool(row.get("is_subscription", False)),
                "traffic_source": row.get("traffic_source") or "Direct / Unknown",
            }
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
        lambda: {
            "reorders": 0,
            "customers": set(),
            "days": [],
            "organic_reorders": 0,
            "organic_customers": set(),
            "organic_days": [],
            "subscription_reorders": 0,
            "subscription_customers": set(),
            "subscription_days": [],
        }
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
        first_date = date.fromisoformat(first_date_str)
        last_date = date.fromisoformat(last_date_str)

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
        first_channel = ordered[0][1][0].get("traffic_source") or "Direct / Unknown"
        cm = cust_meta[cid]
        avg_discount = round(sum(cm["discounts"]) / len(cm["discounts"]), 1) if cm["discounts"] else 0.0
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
            "traffic_source": first_channel,
            "avg_discount_pct": avg_discount,
            "customer_country": cm["country"],
            "return_count": cm["returns"],
        }

        for idx in range(order_count - 1):
            earlier_date = date.fromisoformat(ordered[idx][0][0])
            later_date = date.fromisoformat(ordered[idx + 1][0][0])
            gap_days = max(1, (later_date - earlier_date).days)

            earlier_skus = {it["sku"] for it in ordered[idx][1]}
            later_items_by_sku: dict[str, dict[str, Any]] = defaultdict(
                lambda: {"revenue": 0.0, "margin": 0.0, "is_subscription": False}
            )
            for it in ordered[idx + 1][1]:
                later_items_by_sku[it["sku"]]["revenue"] += it["price"] * it["qty"]
                later_items_by_sku[it["sku"]]["margin"] += it["margin"] * it["qty"]
                if it.get("is_subscription"):
                    later_items_by_sku[it["sku"]]["is_subscription"] = True

            for later_sku, vals in later_items_by_sku.items():
                for earlier_sku in earlier_skus:
                    if later_sku == earlier_sku:
                        rs = reorder_stats[earlier_sku]
                        rs["reorders"] += 1
                        rs["customers"].add(cid)
                        rs["days"].append(gap_days)
                        if vals["is_subscription"]:
                            rs["subscription_reorders"] += 1
                            rs["subscription_customers"].add(cid)
                            rs["subscription_days"].append(gap_days)
                        else:
                            rs["organic_reorders"] += 1
                            rs["organic_customers"].add(cid)
                            rs["organic_days"].append(gap_days)
                    else:
                        st = followed_stats[(later_sku, earlier_sku)]
                        st["transitions"] += 1
                        if idx == 0:
                            st["first_order_transitions"] += 1
                        st["downstream_revenue"] = round(st["downstream_revenue"] + vals["revenue"], 2)
                        st["downstream_margin"] = round(st["downstream_margin"] + vals["margin"], 2)
                        st["days"].append(gap_days)

    for cid, cm in cust_meta.items():
        if cid in customer_nodes:
            continue
        fdate = cm["first_date"] or ref_date
        ldate = cm["last_date"] or ref_date
        avg_discount = round(sum(cm["discounts"]) / len(cm["discounts"]), 1) if cm["discounts"] else 0.0
        customer_nodes[cid] = {
            "key": f"{store_id}:{cid}",
            "store_id": store_id,
            "customer_id": cid,
            "first_order_date": fdate.isoformat(),
            "last_order_date": ldate.isoformat(),
            "order_count": 0,
            "total_spend": 0.0,
            "total_margin": 0.0,
            "avg_order_value": 0.0,
            "first_order_sku": cm["first_sku"],
            "segment": "returned_only",
            "days_since_last_order": max(0, (ref_date - ldate).days),
            "traffic_source": cm["first_channel"] or "Direct / Unknown",
            "avg_discount_pct": avg_discount,
            "customer_country": cm["country"],
            "return_count": cm["returns"],
        }

    vel_window_days = (
        min(30, max(1, (max_order_date - min_order_date).days + 1))
        if (max_order_date and min_order_date)
        else 30
    )
    vel_cutoff = (
        max_order_date - timedelta(days=vel_window_days - 1)
        if max_order_date
        else None
    )

    for sku, p in products.items():
        pq = prod_quality[sku]
        total_lines = pq["total_lines"]
        ret_count = pq["returns"]
        ret_rate = round(ret_count / total_lines, 4) if total_lines > 0 else 0.0
        ratings = pq["ratings"]
        avg_rating = round(sum(ratings) / len(ratings), 2) if ratings else None
        recent_units = (
            sum(q for d, q in pq["sales"] if vel_cutoff is None or d >= vel_cutoff)
        )
        daily_velocity = round(recent_units / vel_window_days, 2)
        inv_qty = pq["inventory_qty"]
        if inv_qty is None:
            days_left = None
            stockout_risk = None
        elif inv_qty <= 0:
            days_left = 0.0
            stockout_risk = "out_of_stock"
        elif daily_velocity > 0:
            days_left = round(inv_qty / daily_velocity, 1)
            stockout_risk = "low_runway" if days_left <= 14.0 else "healthy"
        else:
            days_left = None
            stockout_risk = "healthy"
        p["return_count"] = ret_count
        p["return_rate"] = ret_rate
        p["avg_rating"] = avg_rating
        p["rating_count"] = len(ratings)
        p["inventory_qty"] = inv_qty
        p["daily_velocity"] = daily_velocity
        p["days_of_stock_left"] = days_left
        p["stockout_risk"] = stockout_risk
        p["toxic_warning"] = bool(ret_rate >= 0.15 or (avg_rating is not None and avg_rating < 3.0))

    followed_rows: list[dict[str, Any]] = []
    for (later_sku, earlier_sku), st in followed_stats.items():
        days_list = st["days"]
        avg_days = round(sum(days_list) / len(days_list), 1)
        med_days = round(float(statistics.median(days_list)), 1)
        earlier_ret = products.get(earlier_sku, {}).get("return_rate", 0.0)
        quality_factor = max(0.25, 1.0 - earlier_ret)
        ltv_weight = round((st["transitions"] + (st["downstream_margin"] / 50.0)) * quality_factor, 4)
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
        org_days = rs["organic_days"]
        org_avg = round(sum(org_days) / len(org_days), 1) if org_days else None
        org_med = round(float(statistics.median(org_days)), 1) if org_days else None
        total_reorders = rs["reorders"]
        sub_share = round(rs["subscription_reorders"] / total_reorders, 4) if total_reorders > 0 else 0.0
        reorder_rows.append(
            {
                "sku": sku,
                "reorders": total_reorders,
                "unique_customers": len(rs["customers"]),
                "avg_days_between": avg_days,
                "median_days_between": med_days,
                "organic_reorders": rs["organic_reorders"],
                "subscription_reorders": rs["subscription_reorders"],
                "subscription_share": sub_share,
                "organic_avg_days_between": org_avg,
                "organic_median_days_between": org_med,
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
        p["organic_reorder_count"] = rr["organic_reorders"] if rr else 0
        p["subscription_reorder_count"] = rr["subscription_reorders"] if rr else 0
        p["subscription_share"] = rr["subscription_share"] if rr else 0.0
        p["organic_avg_reorder_days"] = rr["organic_avg_days_between"] if rr else None
        p["organic_median_reorder_days"] = rr["organic_median_days_between"] if rr else None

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

    rb_rows = [
        {"sku": sku, "cid": cid, "returns": stats["returns"], "total_qty": stats["total_qty"]}
        for (sku, cid), stats in returned_by.items()
    ]

    channel_agg: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "customers": 0,
            "vip_count": 0,
            "repeat_count": 0,
            "one_and_done_count": 0,
            "total_revenue": 0.0,
            "discounts": [],
            "returns": 0,
        }
    )
    for cust in customer_nodes.values():
        ch = channel_agg[cust["traffic_source"]]
        ch["customers"] += 1
        if cust["segment"] == "vip_repeat":
            ch["vip_count"] += 1
        elif cust["segment"] == "repeat":
            ch["repeat_count"] += 1
        else:
            ch["one_and_done_count"] += 1
        ch["total_revenue"] += cust["total_spend"]
        ch["discounts"].append(cust["avg_discount_pct"])
        ch["returns"] += cust["return_count"]

    channel_rows = []
    for ch_name, ch in channel_agg.items():
        n = ch["customers"]
        vip_rate = round(ch["vip_count"] / n, 4) if n > 0 else 0.0
        repeat_rate = round((ch["vip_count"] + ch["repeat_count"]) / n, 4) if n > 0 else 0.0
        avg_ltv = round(ch["total_revenue"] / n, 2) if n > 0 else 0.0
        avg_disc = round(sum(ch["discounts"]) / len(ch["discounts"]), 1) if ch["discounts"] else 0.0
        channel_rows.append(
            {
                "key": f"{store_id}:{ch_name}",
                "store_id": store_id,
                "name": ch_name,
                "customers": n,
                "vip_count": ch["vip_count"],
                "repeat_count": ch["repeat_count"],
                "one_and_done_count": ch["one_and_done_count"],
                "vip_rate": vip_rate,
                "repeat_rate": repeat_rate,
                "avg_ltv": avg_ltv,
                "total_revenue": round(ch["total_revenue"], 2),
                "avg_discount_pct": avg_disc,
                "returns": ch["returns"],
            }
        )

    return {
        "store_id": store_id,
        "reference_date": ref_date.isoformat(),
        "products": products,
        "customers": customer_nodes,
        "customer_sku_map": dict(customer_sku_map),
        "purchased_by": pb_rows,
        "returned_by": rb_rows,
        "co_purchased": cp_rows,
        "followed_from": followed_rows,
        "reorders": reorder_rows,
        "channels": channel_rows,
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

    counts = Counter(comm.values())
    ordered_ids = [cid for cid, _ in counts.most_common()]
    remap = {old: idx for idx, old in enumerate(ordered_ids)}
    return {u: remap[c] for u, c in comm.items()}


def _betweenness_centrality(
    nodes: list[str],
    edges: list[tuple[str, str]],
) -> dict[str, float]:
    """Compute normalized undirected Betweenness Centrality using Brandes' algorithm."""
    n = len(nodes)
    if n < 3:
        return {u: 0.0 for u in nodes}

    adj: dict[str, set[str]] = {u: set() for u in nodes}
    for u, v in edges:
        if u != v and u in adj and v in adj:
            adj[u].add(v)
            adj[v].add(u)

    cb = {u: 0.0 for u in nodes}
    for s in nodes:
        stack: list[str] = []
        pred: dict[str, list[str]] = {w: [] for w in nodes}
        sigma: dict[str, float] = {w: 0.0 for w in nodes}
        sigma[s] = 1.0
        dist: dict[str, int] = {w: -1 for w in nodes}
        dist[s] = 0
        q: deque[str] = deque([s])

        while q:
            v = q.popleft()
            stack.append(v)
            for w in adj[v]:
                if dist[w] < 0:
                    q.append(w)
                    dist[w] = dist[v] + 1
                if dist[w] == dist[v] + 1:
                    sigma[w] += sigma[v]
                    pred[w].append(v)

        delta: dict[str, float] = {w: 0.0 for w in nodes}
        while stack:
            w = stack.pop()
            for v in pred[w]:
                if sigma[w] > 0:
                    delta[v] += (sigma[v] / sigma[w]) * (1.0 + delta[w])
            if w != s:
                cb[w] += delta[w]

    norm = (n - 1) * (n - 2)
    return {u: round(cb[u] / norm, 4) if norm > 0 else 0.0 for u in nodes}


def _score_future_vips(
    customers: dict[str, dict[str, Any]],
    customer_sku_map: dict[str, list[str]],
    products: dict[str, dict[str, Any]],
) -> None:
    """Score 1-order customers by structural similarity to VIP repeat buyers."""
    vip_profiles: list[set[str]] = []
    for cid, cust in customers.items():
        if cust["segment"] == "vip_repeat":
            traits = {f"sku:{s}" for s in customer_sku_map.get(cid, [])}
            traits.add(f"ch:{cust.get('traffic_source', 'Direct / Unknown')}")
            vip_profiles.append(traits)

    top_gateway_score = max(
        (p.get("gateway_score", 0.0) for p in products.values()),
        default=0.0,
    )

    for cid, cust in customers.items():
        if cust["segment"] != "one_and_done":
            cust["future_vip_score"] = 1.0 if cust["segment"] == "vip_repeat" else 0.5
            cust["future_vip_reason"] = cust["segment"]
            continue

        if not vip_profiles:
            fsku = cust["first_order_sku"]
            g_ratio = (
                products.get(fsku, {}).get("gateway_score", 0.0) / top_gateway_score
                if top_gateway_score > 0
                else 0.0
            )
            cust["future_vip_score"] = round(g_ratio * 0.85, 4)
            cust["future_vip_reason"] = f"Bought gateway SKU {fsku}"
            continue

        traits = {f"sku:{s}" for s in customer_sku_map.get(cid, [])}
        traits.add(f"ch:{cust.get('traffic_source', 'Direct / Unknown')}")
        sims = []
        for vp in vip_profiles:
            union = len(traits | vp)
            if union > 0:
                sims.append(len(traits & vp) / union)
        sims.sort(reverse=True)
        top_sim = sum(sims[:5]) / len(sims[:5]) if sims else 0.0

        fsku = cust["first_order_sku"]
        g_bonus = (
            (products.get(fsku, {}).get("gateway_score", 0.0) / top_gateway_score) * 0.25
            if top_gateway_score > 0
            else 0.0
        )
        score = round(min(0.99, top_sim * 0.75 + g_bonus), 4)
        cust["future_vip_score"] = score
        cust["future_vip_reason"] = (
            f"Matches VIP pattern ({fsku} via {cust.get('traffic_source', 'Direct')})"
        )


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

    ltv_edges = [(f["later"], f["earlier"], f["ltv_weight"]) for f in followed_from]
    first_order_edges = [
        (f["later"], f["earlier"], float(f["first_order_transitions"]))
        for f in followed_from
        if f["first_order_transitions"] > 0
    ]

    gateway_scores = _article_rank(skus, ltv_edges)
    first_order_scores = _article_rank(skus, first_order_edges)
    clusters = _detect_communities(skus, undirected_sim)

    bridge_edges = [(u, v) for (u, v, _) in undirected_sim] + [
        (f["earlier"], f["later"]) for f in followed_from
    ]
    bridge_scores = _betweenness_centrality(skus, bridge_edges)

    cross_neighbors: dict[str, set[int]] = defaultdict(set)
    for u, v in bridge_edges:
        cu = clusters.get(u)
        cv = clusters.get(v)
        if cu is not None and cv is not None and cu != cv:
            cross_neighbors[u].add(cv)
            cross_neighbors[v].add(cu)

    total_first_buyers = sum(p.get("first_order_buyers", 0) for p in products.values())
    total_first_repeat = sum(p.get("first_order_repeat_buyers", 0) for p in products.values())
    prior_repeat_rate = (total_first_repeat / total_first_buyers) if total_first_buyers > 0 else 0.0
    total_first_ltv_sum = sum(
        p.get("avg_first_buyer_ltv", 0.0) * p.get("first_order_buyers", 0) for p in products.values()
    )
    prior_ltv = (total_first_ltv_sum / total_first_buyers) if total_first_buyers > 0 else 0.0
    prior_m = EMPIRICAL_BAYES_PRIOR_WEIGHT

    for sku, p in products.items():
        fb = int(p.get("first_order_buyers", 0))
        rb = int(p.get("first_order_repeat_buyers", 0))
        conf_factor = 0.5 + 0.5 * (fb / (fb + prior_m)) if (fb + prior_m) > 0 else 0.5
        p["gateway_score"] = round(gateway_scores.get(sku, 0.0) * conf_factor, 4)
        p["first_order_gateway_score"] = round(first_order_scores.get(sku, 0.0) * conf_factor, 4)
        p["persona_cluster"] = clusters.get(sku, 0)
        p["bridge_score"] = bridge_scores.get(sku, 0.0)
        p["cross_persona_links"] = len(cross_neighbors.get(sku, set()))
        p["is_bridge_sku"] = bool(p["bridge_score"] > 0 and p["cross_persona_links"] > 0)
        p["max_cpa_first_order"] = round(p.get("margin", 0.0), 2)
        ltv_base = p.get("avg_first_buyer_ltv") or p.get("price", 0.0)
        p["max_cpa_ltv"] = round(ltv_base * p.get("margin_pct", 0.65), 2)

        smoothed_rr = round((rb + prior_m * prior_repeat_rate) / (fb + prior_m), 4)
        ltv_prior = prior_ltv if prior_ltv > 0 else p.get("price", 0.0)
        raw_ltv = p.get("avg_first_buyer_ltv", 0.0)
        smoothed_ltv = round((raw_ltv * fb + prior_m * ltv_prior) / (fb + prior_m), 2)
        p["sample_confidence"] = "high" if fb >= 30 else ("medium" if fb >= 10 else "low")
        p["smoothed_repeat_rate"] = smoothed_rr
        p["smoothed_avg_ltv"] = smoothed_ltv
        p["smoothed_max_cpa_ltv"] = round(smoothed_ltv * p.get("margin_pct", 0.65), 2)

    followup_days_by_sku: dict[str, list[float]] = defaultdict(list)
    for f in followed_from:
        followup_days_by_sku[f["earlier"]].append(f["median_days_between"])

    expected_cadence_by_sku: dict[str, float] = {}
    for sku, p in products.items():
        if p.get("organic_median_reorder_days"):
            expected_cadence_by_sku[sku] = float(p["organic_median_reorder_days"])
        elif p.get("median_reorder_days"):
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

    _score_future_vips(customers, customer_sku_map, products)
    payload["similar_bundles"] = similar_edges
    return payload


def merge_order_rows(
    existing_rows: list[dict[str, Any]],
    new_rows: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Merge existing and newly uploaded order line items, deduplicating by (order_id, sku)."""
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for row in existing_rows:
        merged[(row["order_id"], row["sku"].upper())] = row

    added = 0
    updated = 0
    for row in new_rows:
        key = (row["order_id"], row["sku"].upper())
        if key in merged:
            updated += 1
        else:
            added += 1
        merged[key] = row

    return list(merged.values()), {
        "existing_rows": len(existing_rows),
        "new_rows": len(new_rows),
        "added_rows": added,
        "updated_rows": updated,
        "total_rows": len(merged),
    }


def load_store_order_lines(driver: Any, store_id: str) -> list[dict[str, Any]]:
    """Fetch persisted OrderLine items for a store from Neo4j."""
    records, _, _ = driver.execute_query(
        """
        MATCH (o:OrderLine)
        WHERE o.store_id = $store_id OR (o.store_id IS NULL AND $store_id = 'default')
        RETURN
            o.order_id AS order_id,
            o.customer_id AS customer_id,
            o.order_date AS order_date,
            o.sku AS sku,
            o.product_name AS product_name,
            o.category AS category,
            o.price AS price,
            o.cost AS cost,
            coalesce(o.cost_estimated, true) AS cost_estimated,
            o.qty AS qty,
            coalesce(o.is_returned, false) AS is_returned,
            coalesce(o.is_subscription, false) AS is_subscription,
            coalesce(o.traffic_source, 'Direct / Unknown') AS traffic_source,
            coalesce(o.discount_percent, 0.0) AS discount_percent,
            o.rating AS rating,
            o.inventory_qty AS inventory_qty,
            coalesce(o.customer_country, '') AS customer_country
        """,
        store_id=store_id,
    )
    return [r.data() for r in records]


def ingest_store_orders(
    driver: Any,
    new_rows: list[dict[str, Any]],
    store_id: str = "default",
    mode: str = "replace",
) -> dict[str, Any]:
    """Ingest order rows in 'replace' or 'append' mode and recompute store graph analytics."""
    existing_rows: list[dict[str, Any]] = []
    if mode == "append":
        existing_rows = load_store_order_lines(driver, store_id)
        if not existing_rows:
            existing_products, _, _ = driver.execute_query(
                """
                MATCH (p:Product)
                WHERE p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default')
                RETURN count(p) AS cnt
                """,
                store_id=store_id,
            )
            if existing_products and existing_products[0]["cnt"] > 0:
                raise ValueError(
                    f"Store '{store_id}' has legacy graph nodes without an order ledger. "
                    "Run one 'Replace' import first, then subsequent uploads can use 'Append / Merge'."
                )

    merged_rows, merge_stats = merge_order_rows(existing_rows, new_rows)
    graph_payload = compute_local_graph_analytics(
        build_graph_payload(merged_rows, store_id=store_id)
    )
    graph_stats = write_store_graph_to_neo4j(driver, graph_payload, order_rows=merged_rows)
    return {
        "mode": mode,
        "merge": merge_stats,
        "stats": graph_stats,
    }


def ensure_store_indexes(driver: Any) -> None:
    """Create uniqueness constraints and store_id indexes for fast multi-tenant queries."""
    statements = [
        "DROP CONSTRAINT product_sku IF EXISTS",
        "DROP CONSTRAINT customer_id IF EXISTS",
        "CREATE CONSTRAINT product_key IF NOT EXISTS FOR (p:Product) REQUIRE p.key IS UNIQUE",
        "CREATE CONSTRAINT customer_key IF NOT EXISTS FOR (c:Customer) REQUIRE c.key IS UNIQUE",
        "CREATE CONSTRAINT order_line_key IF NOT EXISTS FOR (o:OrderLine) REQUIRE o.key IS UNIQUE",
        "CREATE CONSTRAINT channel_key IF NOT EXISTS FOR (ch:Channel) REQUIRE ch.key IS UNIQUE",
        "CREATE CONSTRAINT user_email IF NOT EXISTS FOR (u:User) REQUIRE u.email IS UNIQUE",
        "CREATE CONSTRAINT store_id_unique IF NOT EXISTS FOR (s:Store) REQUIRE s.store_id IS UNIQUE",
        "CREATE INDEX product_store_id IF NOT EXISTS FOR (p:Product) ON (p.store_id)",
        "CREATE INDEX customer_store_id IF NOT EXISTS FOR (c:Customer) ON (c.store_id)",
        "CREATE INDEX order_line_store_id IF NOT EXISTS FOR (o:OrderLine) ON (o.store_id)",
        "CREATE INDEX channel_store_id IF NOT EXISTS FOR (ch:Channel) ON (ch.store_id)",
        "CREATE INDEX attribution_store_id IF NOT EXISTS FOR (e:AttributionEvent) ON (e.store_id)",
    ]
    for stmt in statements:
        driver.execute_query(stmt)


def _exec_batched_unwind(driver: Any, query: str, rows: list[dict[str, Any]], batch_size: int = 2000) -> None:
    """Execute an UNWIND write query in bounded chunks to avoid large transaction memory spikes."""
    for start in range(0, len(rows), batch_size):
        driver.execute_query(query, rows=rows[start : start + batch_size])


def write_store_graph_to_neo4j(
    driver: Any,
    payload: dict[str, Any],
    order_rows: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Persist a store's graph (products, customers, edges, order ledger, and analytics) into Neo4j."""
    store_id = payload["store_id"]

    ensure_store_indexes(driver)
    driver.execute_query("MERGE (:Store {store_id: $store_id})", store_id=store_id)

    driver.execute_query(
        """
        MATCH (n)
        WHERE (n:Product OR n:Customer OR n:OrderLine OR n:Channel)
          AND (n.store_id = $store_id OR (n.store_id IS NULL AND $store_id = 'default'))
        DETACH DELETE n
        """,
        store_id=store_id,
    )

    if order_rows:
        ledger_rows = [
            {
                "key": f"{store_id}:{r['order_id']}:{r['sku'].upper()}",
                "store_id": store_id,
                **r,
            }
            for r in order_rows
        ]
        _exec_batched_unwind(
            driver,
            """
            UNWIND $rows AS row
            MERGE (o:OrderLine {key: row.key})
            SET o.store_id = row.store_id,
                o.order_id = row.order_id,
                o.customer_id = row.customer_id,
                o.order_date = row.order_date,
                o.sku = row.sku,
                o.product_name = row.product_name,
                o.category = row.category,
                o.price = row.price,
                o.cost = row.cost,
                o.cost_estimated = row.cost_estimated,
                o.qty = row.qty,
                o.is_returned = coalesce(row.is_returned, false),
                o.is_subscription = coalesce(row.is_subscription, false),
                o.traffic_source = coalesce(row.traffic_source, 'Direct / Unknown'),
                o.discount_percent = coalesce(row.discount_percent, 0.0),
                o.rating = row.rating,
                o.inventory_qty = row.inventory_qty,
                o.customer_country = coalesce(row.customer_country, '')
            """,
            ledger_rows,
        )

    product_rows = list(payload["products"].values())
    _exec_batched_unwind(
        driver,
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
            p.sample_confidence = row.sample_confidence,
            p.smoothed_repeat_rate = row.smoothed_repeat_rate,
            p.smoothed_avg_ltv = row.smoothed_avg_ltv,
            p.smoothed_max_cpa_ltv = row.smoothed_max_cpa_ltv,
            p.reorder_count = row.reorder_count,
            p.reorder_customers = row.reorder_customers,
            p.avg_reorder_days = row.avg_reorder_days,
            p.median_reorder_days = row.median_reorder_days,
            p.organic_reorder_count = row.organic_reorder_count,
            p.subscription_reorder_count = row.subscription_reorder_count,
            p.subscription_share = row.subscription_share,
            p.organic_avg_reorder_days = row.organic_avg_reorder_days,
            p.organic_median_reorder_days = row.organic_median_reorder_days,
            p.return_count = row.return_count,
            p.return_rate = row.return_rate,
            p.avg_rating = row.avg_rating,
            p.rating_count = row.rating_count,
            p.inventory_qty = row.inventory_qty,
            p.daily_velocity = row.daily_velocity,
            p.days_of_stock_left = row.days_of_stock_left,
            p.stockout_risk = row.stockout_risk,
            p.toxic_warning = row.toxic_warning,
            p.gateway_score = row.gateway_score,
            p.first_order_gateway_score = row.first_order_gateway_score,
            p.persona_cluster = row.persona_cluster,
            p.bridge_score = row.bridge_score,
            p.cross_persona_links = row.cross_persona_links,
            p.is_bridge_sku = row.is_bridge_sku,
            p.max_cpa_first_order = row.max_cpa_first_order,
            p.max_cpa_ltv = row.max_cpa_ltv
        """,
        product_rows,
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
            c.persona_cluster = row.persona_cluster,
            c.traffic_source = row.traffic_source,
            c.avg_discount_pct = row.avg_discount_pct,
            c.customer_country = row.customer_country,
            c.return_count = row.return_count,
            c.future_vip_score = row.future_vip_score,
            c.future_vip_reason = row.future_vip_reason
        """,
        rows=customer_rows,
    )

    channel_rows = payload.get("channels", [])
    if channel_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MERGE (ch:Channel {key: row.key})
            SET ch.store_id = row.store_id,
                ch.name = row.name,
                ch.customers = row.customers,
                ch.vip_count = row.vip_count,
                ch.repeat_count = row.repeat_count,
                ch.one_and_done_count = row.one_and_done_count,
                ch.vip_rate = row.vip_rate,
                ch.repeat_rate = row.repeat_rate,
                ch.avg_ltv = row.avg_ltv,
                ch.total_revenue = row.total_revenue,
                ch.avg_discount_pct = row.avg_discount_pct,
                ch.returns = row.returns
            """,
            rows=channel_rows,
        )
        acq_rows = [
            {"ckey": c["key"], "chkey": f"{store_id}:{c['traffic_source']}"}
            for c in customer_rows
        ]
        if acq_rows:
            driver.execute_query(
                """
                UNWIND $rows AS row
                MATCH (c:Customer {key: row.ckey}), (ch:Channel {key: row.chkey})
                MERGE (c)-[:ACQUIRED_VIA]->(ch)
                """,
                rows=acq_rows,
            )

    ret_rows = [
        {"pkey": f"{store_id}:{r['sku']}", "ckey": f"{store_id}:{r['cid']}", **r}
        for r in payload.get("returned_by", [])
    ]
    if ret_rows:
        driver.execute_query(
            """
            UNWIND $rows AS row
            MATCH (p:Product {key: row.pkey}), (c:Customer {key: row.ckey})
            MERGE (c)-[r:RETURNED]->(p)
            SET r.returns = row.returns,
                r.total_qty = row.total_qty
            """,
            rows=ret_rows,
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
                r.median_days_between = row.median_days_between,
                r.organic_reorders = row.organic_reorders,
                r.subscription_reorders = row.subscription_reorders,
                r.subscription_share = row.subscription_share,
                r.organic_avg_days_between = row.organic_avg_days_between,
                r.organic_median_days_between = row.organic_median_days_between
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
