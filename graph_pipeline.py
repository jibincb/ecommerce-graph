"""Shared CSV/XLSX ingestion, graph construction, local GDS-compatible analytics, and Neo4j persistence."""

from __future__ import annotations

import csv
import io
import re
import statistics
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from itertools import combinations
from typing import Any
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape


DEFAULT_COST_RATIO = 0.35

COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "order_id": (
        "order_id",
        "order id",
        "order",
        "name",
        "order number",
        "order_number",
        "invoiceno",
        "invoice_no",
        "invoice",
        "transaction_id",
    ),
    "customer_id": (
        "customer_id",
        "customer id",
        "customerid",
        "email",
        "customer email",
        "customer_email",
        "buyer_id",
        "user_id",
        "client_id",
    ),
    "order_date": (
        "order_date",
        "order date",
        "created at",
        "created_at",
        "invoicedate",
        "invoice_date",
        "date",
        "purchase_date",
        "purchased_at",
        "paid at",
    ),
    "sku": (
        "sku",
        "lineitem sku",
        "lineitem_sku",
        "variant sku",
        "product_sku",
        "stockcode",
        "stock_code",
        "item_sku",
        "product_id",
    ),
    "product_name": (
        "product_name",
        "product name",
        "lineitem name",
        "lineitem_name",
        "description",
        "item_name",
        "title",
        "product",
    ),
    "category": (
        "category",
        "product_category",
        "product type",
        "product_type",
        "type",
        "vendor",
        "department",
    ),
    "price": (
        "price",
        "product_price",
        "product price",
        "discounted_price",
        "discounted price",
        "lineitem price",
        "lineitem_price",
        "unitprice",
        "unit_price",
        "item_price",
        "sale_price",
        "selling_price",
        "amount",
    ),
    "unit_cost": (
        "unit_cost",
        "unit cost",
        "cost",
        "cogs",
        "cost_per_item",
    ),
    "profit": (
        "profit",
        "net_profit",
        "margin_amount",
    ),
    "qty": (
        "qty",
        "quantity",
        "lineitem quantity",
        "lineitem_quantity",
        "units",
        "count",
    ),
    "status": (
        "financial status",
        "financial_status",
        "status",
        "order_status",
    ),
    "cancelled_at": (
        "cancelled at",
        "cancelled_at",
        "canceled_at",
    ),
    "is_returned": (
        "is_returned",
        "returned",
        "return_flag",
    ),
}


def _normalize_header(name: str) -> str:
    return re.sub(r"[\s_\-]+", " ", name.strip().lower().lstrip("\ufeff")).strip()


def infer_column_mapping(
    fieldnames: list[str],
    explicit_mapping: dict[str, str] | None = None,
) -> dict[str, str]:
    """Resolve canonical field -> CSV header name using explicit mapping and common aliases."""
    normalized_to_actual: dict[str, str] = {}
    for col in fieldnames:
        if col and col.strip():
            normalized_to_actual[_normalize_header(col)] = col

    mapping: dict[str, str] = {}
    if explicit_mapping:
        for canonical, target_col in explicit_mapping.items():
            if not target_col:
                continue
            norm = _normalize_header(target_col)
            if target_col in fieldnames:
                mapping[canonical] = target_col
            elif norm in normalized_to_actual:
                mapping[canonical] = normalized_to_actual[norm]

    for canonical, aliases in COLUMN_ALIASES.items():
        if canonical in mapping:
            continue
        for alias in aliases:
            norm_alias = _normalize_header(alias)
            if norm_alias in normalized_to_actual:
                mapping[canonical] = normalized_to_actual[norm_alias]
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

    # ISO date / timestamp prefix (2026-01-10, 2026-01-10T14:22:00Z, 2026-01-10 14:22:00 -0500)
    iso_match = re.match(r"^(\d{4}-\d{2}-\d{2})", raw)
    if iso_match:
        return date.fromisoformat(iso_match.group(1))

    # Strip trailing timezone offset or AM/PM variations cleanly
    cleaned = re.sub(r"\s+[+-]\d{2}:?\d{2}$", "", raw).strip()
    for fmt in (
        "%m/%d/%Y",
        "%m/%d/%Y %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%y",
        "%m/%d/%y %H:%M",
        "%d/%m/%Y",
        "%d/%m/%Y %H:%M",
        "%d-%m-%Y",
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


def parse_orders_csv_text(
    csv_text: str,
    column_mapping: dict[str, str] | None = None,
    return_stats: bool = False,
) -> list[dict[str, Any]] | tuple[list[dict[str, Any]], dict[str, Any]]:
    """Parse CSV text with flexible headers, currency formatting, and date formats."""
    cleaned_text = csv_text.lstrip("\ufeff").strip()
    if not cleaned_text:
        raise ValueError("CSV file is empty or missing a header row.")

    delimiter = _sniff_delimiter(cleaned_text)
    reader = csv.DictReader(io.StringIO(cleaned_text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError("CSV file is empty or missing a header row.")

    fieldnames = [f for f in reader.fieldnames if f is not None]
    mapping = infer_column_mapping(fieldnames, column_mapping)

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
    order_defaults: dict[str, dict[str, str]] = {}

    for raw in reader:
        get_val = lambda key: (raw.get(mapping[key]) or "").strip() if key in mapping else ""

        status = get_val("status").lower()
        cancelled_at = get_val("cancelled_at")
        is_returned = get_val("is_returned").lower() in {"1", "true", "yes", "y"}
        if cancelled_at or is_returned or status in {"refunded", "voided", "cancelled", "canceled"}:
            skipped_rows += 1
            continue

        order_id = get_val("order_id")
        if not order_id:
            skipped_rows += 1
            continue

        # Support Shopify-style multi-line orders where customer/date may be blank on row 2+
        customer_id = get_val("customer_id")
        raw_date = get_val("order_date")
        if order_id in order_defaults:
            customer_id = customer_id or order_defaults[order_id]["customer_id"]
            raw_date = raw_date or order_defaults[order_id]["order_date"]
        order_defaults[order_id] = {
            "customer_id": customer_id,
            "order_date": raw_date,
        }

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
            }
        )

    if not rows:
        raise ValueError("No valid order rows remained after parsing (check date, SKU, and quantity columns).")

    if return_stats:
        return rows, {"skipped_rows": skipped_rows, "applied_mapping": mapping}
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
            earlier_date = date.fromisoformat(ordered[idx][0][0])
            later_date = date.fromisoformat(ordered[idx + 1][0][0])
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

    for sku, p in products.items():
        p["gateway_score"] = gateway_scores.get(sku, 0.0)
        p["first_order_gateway_score"] = first_order_scores.get(sku, 0.0)
        p["persona_cluster"] = clusters.get(sku, 0)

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
            o.qty AS qty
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


def write_store_graph_to_neo4j(
    driver: Any,
    payload: dict[str, Any],
    order_rows: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Persist a store's graph (products, customers, edges, order ledger, and analytics) into Neo4j."""
    store_id = payload["store_id"]

    driver.execute_query("DROP CONSTRAINT product_sku IF EXISTS")
    driver.execute_query("DROP CONSTRAINT customer_id IF EXISTS")
    driver.execute_query(
        "CREATE CONSTRAINT product_key IF NOT EXISTS FOR (p:Product) REQUIRE p.key IS UNIQUE"
    )
    driver.execute_query(
        "CREATE CONSTRAINT customer_key IF NOT EXISTS FOR (c:Customer) REQUIRE c.key IS UNIQUE"
    )
    driver.execute_query(
        "CREATE CONSTRAINT order_line_key IF NOT EXISTS FOR (o:OrderLine) REQUIRE o.key IS UNIQUE"
    )

    driver.execute_query(
        """
        MATCH (n)
        WHERE (n:Product OR n:Customer OR n:OrderLine)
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
        driver.execute_query(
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
                o.qty = row.qty
            """,
            rows=ledger_rows,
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
