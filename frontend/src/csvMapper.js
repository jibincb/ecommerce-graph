export const CANONICAL_FIELDS = [
  { key: "order_id", label: "Order ID", required: true },
  { key: "customer_id", label: "Customer ID / Email", required: true },
  { key: "order_date", label: "Order date", required: true },
  { key: "sku", label: "SKU / Product ID", required: false },
  { key: "product_name", label: "Product name", required: false },
  { key: "price", label: "Unit price", required: true },
  { key: "qty", label: "Quantity", required: true },
  { key: "category", label: "Category (optional)", required: false },
  { key: "unit_cost", label: "Unit cost (optional)", required: false },
  { key: "traffic_source", label: "Traffic source (optional)", required: false },
  { key: "discount_percent", label: "Discount % (optional)", required: false },
  { key: "rating", label: "Rating (optional)", required: false },
  { key: "is_returned", label: "Returned flag (optional)", required: false },
  { key: "inventory_qty", label: "Stock qty (optional)", required: false },
  { key: "is_subscription", label: "Subscription / Selling plan (optional)", required: false },
  { key: "order_tags", label: "Order tags (optional)", required: false },
];

export function getMissingRequiredFields(mapping) {
  const missing = CANONICAL_FIELDS.filter((f) => f.required && !mapping[f.key]).map(
    (f) => f.label
  );
  if (!mapping.sku && !mapping.product_name) {
    missing.push("SKU / Product ID or Product name");
  }
  return missing;
}

export const PRESET_OPTIONS = [
  { id: "auto", label: "Auto-detect" },
  { id: "shopify", label: "Shopify Orders Export" },
  { id: "woocommerce", label: "WooCommerce Export" },
  { id: "kaggle_retail", label: "Kaggle / UCI Online Retail" },
];

const ALIASES = {
  auto: {
    order_id: ["order_id", "order id", "order", "name", "order number", "invoiceno", "invoice no", "invoice"],
    customer_id: ["customer_id", "customer id", "customerid", "email", "customer email", "buyer id", "user id"],
    order_date: ["order_date", "order date", "created at", "invoicedate", "invoice date", "date", "paid at"],
    sku: ["sku", "lineitem sku", "variant sku", "product sku", "stockcode", "stock code", "product id"],
    product_name: ["product_name", "product name", "lineitem name", "description", "item name", "title", "product"],
    category: ["category", "product category", "product type", "type", "vendor", "department"],
    price: [
      "price",
      "product price",
      "discounted price",
      "lineitem price",
      "unitprice",
      "unit price",
      "item price",
      "sale price",
      "amount",
    ],
    unit_cost: ["unit_cost", "unit cost", "cost", "cogs"],
    qty: ["qty", "quantity", "lineitem quantity", "units", "count"],
    traffic_source: ["traffic_source", "traffic source", "utm_source", "acquisition channel", "channel", "source"],
    discount_percent: ["discount_percent", "discount percent", "discount_pct", "discount", "promo discount"],
    rating: ["rating", "review_rating", "stars"],
    is_returned: ["is_returned", "returned", "return_flag"],
    inventory_qty: ["inventory_qty", "inventory", "stock", "stock on hand", "qty available"],
    is_subscription: ["is_subscription", "subscription", "selling plan", "selling plan name", "order type", "recurring", "autoship"],
    order_tags: ["tags", "order tags", "lineitem properties"],
  },
  shopify: {
    order_id: ["name", "order_id", "id"],
    customer_id: ["email", "customer email", "customer_id"],
    order_date: ["created at", "paid at", "order_date"],
    sku: ["lineitem sku", "variant sku", "sku"],
    product_name: ["lineitem name", "product_name"],
    category: ["vendor", "product type", "category"],
    price: ["lineitem price", "price"],
    unit_cost: ["unit_cost", "cost"],
    qty: ["lineitem quantity", "qty", "quantity"],
    is_subscription: ["selling plan name", "selling plan", "subscription"],
    order_tags: ["tags"],
  },
  woocommerce: {
    order_id: ["order number", "order id", "order_id"],
    customer_id: ["customer email", "billing email", "customer_id", "email"],
    order_date: ["order date", "date", "order_date"],
    sku: ["sku", "product sku"],
    product_name: ["item name", "product name", "product_name"],
    category: ["category", "product category"],
    price: ["item cost", "unit price", "price"],
    unit_cost: ["unit_cost", "cost"],
    qty: ["quantity", "qty"],
  },
  kaggle_retail: {
    order_id: ["invoiceno", "invoice_no", "order_id"],
    customer_id: ["customerid", "customer_id"],
    order_date: ["invoicedate", "invoice_date", "order_date"],
    sku: ["stockcode", "stock_code", "sku"],
    product_name: ["description", "product_name"],
    category: ["country", "category"],
    price: ["unitprice", "unit_price", "price"],
    unit_cost: ["unit_cost", "cost"],
    qty: ["quantity", "qty"],
  },
};

function norm(s) {
  return String(s || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
}

function sniffDelimiter(line) {
  const counts = [",", ";", "\t"].map((d) => ({
    d,
    n: (line.match(new RegExp(d === "\t" ? "\\t" : d, "g")) || []).length,
  }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0].n > 0 ? counts[0].d : ",";
}

function parseCsvLine(line, delimiter) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCsvPreview(text, maxPreviewRows = 4) {
  const cleaned = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) return null;

  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return null;

  const delimiter = sniffDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).filter(Boolean);
  if (headers.length === 0) return null;

  const rows = [];
  for (let i = 1; i < Math.min(lines.length, 1 + maxPreviewRows); i += 1) {
    const vals = parseCsvLine(lines[i], delimiter);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? "";
    });
    rows.push(obj);
  }

  return {
    headers,
    rows,
    totalRows: Math.max(0, lines.length - 1),
  };
}

export function autoMapColumns(headers, preset = "auto", savedMapping = null) {
  const headerByNorm = new Map();
  for (const h of headers) {
    headerByNorm.set(norm(h), h);
  }

  const presetMap = ALIASES[preset] || ALIASES.auto;
  const fallbackMap = ALIASES.auto;
  const mapping = {};

  for (const field of CANONICAL_FIELDS) {
    const k = field.key;
    if (savedMapping?.[k] && headers.includes(savedMapping[k])) {
      mapping[k] = savedMapping[k];
      continue;
    }
    const candidates = [...(presetMap[k] || []), ...(fallbackMap[k] || [])];
    for (const alias of candidates) {
      const found = headerByNorm.get(norm(alias));
      if (found) {
        mapping[k] = found;
        break;
      }
    }
  }

  return mapping;
}
