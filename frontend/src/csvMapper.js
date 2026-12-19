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
  { key: "discount_amount", label: "Discount amount (optional)", required: false },
  { key: "customer_country", label: "Country (optional)", required: false },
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

const PLATFORM_LABELS = {
  shopify: "Shopify Orders Export",
  woocommerce: "WooCommerce Export",
  kaggle_retail: "Online Retail Export",
  custom: "Custom Spreadsheet",
};

const ALIASES = {
  auto: {
    order_id: [
      "order_id",
      "order id",
      "order",
      "name",
      "order number",
      "order no",
      "order #",
      "invoiceno",
      "invoice no",
      "invoice",
      "transaction id",
      "receipt no",
      "bill no",
      "id",
    ],
    customer_id: [
      "customer_id",
      "customer id",
      "customerid",
      "email",
      "customer email",
      "billing email",
      "buyer email",
      "buyer id",
      "user id",
      "client id",
      "customer phone",
      "billing phone",
      "phone",
      "mobile",
      "customer name",
      "billing name",
    ],
    order_date: [
      "order_date",
      "order date",
      "created at",
      "paid at",
      "invoicedate",
      "invoice date",
      "date",
      "purchase date",
      "order created",
      "order created at",
      "completed date",
      "sale date",
      "order timestamp",
      "timestamp",
    ],
    sku: [
      "sku",
      "lineitem sku",
      "variant sku",
      "product sku",
      "item sku",
      "stockcode",
      "stock code",
      "product id",
      "item code",
      "product code",
      "merchant sku",
      "barcode",
    ],
    product_name: [
      "product_name",
      "product name",
      "lineitem name",
      "lineitem title",
      "item name",
      "item title",
      "product title",
      "sku name",
      "description",
      "title",
      "product",
    ],
    category: [
      "category",
      "product category",
      "product type",
      "vendor",
      "brand",
      "collection",
      "type",
      "department",
    ],
    price: [
      "price",
      "lineitem price",
      "product price",
      "discounted price",
      "unitprice",
      "unit price",
      "item price",
      "item cost",
      "sale price",
      "selling price",
      "unit selling price",
      "net price",
      "mrp",
      "rate",
      "amount",
    ],
    unit_cost: [
      "unit_cost",
      "unit cost",
      "cost",
      "cogs",
      "unit cogs",
      "cost per item",
      "cost price",
      "landing cost",
      "purchase price",
    ],
    qty: [
      "qty",
      "quantity",
      "lineitem quantity",
      "lineitem qty",
      "item quantity",
      "order quantity",
      "ordered qty",
      "sold qty",
      "units",
      "count",
    ],
    traffic_source: [
      "traffic_source",
      "traffic source",
      "utm_source",
      "utm source",
      "acquisition channel",
      "marketing channel",
      "sales channel",
      "referring site",
      "source name",
      "channel",
      "source",
    ],
    discount_percent: [
      "discount_percent",
      "discount percent",
      "discount_pct",
      "discount pct",
      "discount %",
      "promo discount",
      "discount",
    ],
    discount_amount: [
      "discount amount",
      "lineitem discount",
      "total discount",
      "coupon amount",
      "promo amount",
    ],
    customer_country: [
      "customer country",
      "shipping country",
      "billing country",
      "country",
      "region",
    ],
    rating: ["rating", "review_rating", "review rating", "stars"],
    is_returned: ["is_returned", "returned", "return_flag", "return flag"],
    inventory_qty: ["inventory_qty", "inventory qty", "inventory", "stock", "stock on hand", "qty available"],
    is_subscription: [
      "is_subscription",
      "subscription",
      "selling plan",
      "selling plan name",
      "order type",
      "recurring",
      "autoship",
    ],
    order_tags: ["tags", "order tags", "lineitem properties"],
  },
  shopify: {
    order_id: ["name", "order_id", "id"],
    customer_id: ["email", "billing email", "phone", "customer_id"],
    order_date: ["created at", "paid at", "order_date"],
    sku: ["lineitem sku", "variant sku", "sku"],
    product_name: ["lineitem name", "product_name"],
    category: ["vendor", "product type", "category"],
    price: ["lineitem price", "price"],
    unit_cost: ["unit_cost", "cost"],
    qty: ["lineitem quantity", "qty", "quantity"],
    traffic_source: ["source", "referring site", "utm source"],
    discount_amount: ["discount amount", "lineitem discount"],
    customer_country: ["shipping country", "billing country"],
    is_subscription: ["selling plan name", "selling plan", "subscription"],
    order_tags: ["tags"],
  },
  woocommerce: {
    order_id: ["order number", "order id", "order_id"],
    customer_id: ["billing email", "customer email", "customer_id", "email", "billing phone"],
    order_date: ["order date", "date", "order_date"],
    sku: ["sku", "product sku"],
    product_name: ["item name", "product name", "product_name"],
    category: ["category", "product category"],
    price: ["item cost", "unit price", "price"],
    unit_cost: ["unit_cost", "cost"],
    qty: ["quantity", "qty"],
    customer_country: ["shipping country", "billing country", "country"],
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

const FUZZY_RULES = [
  { key: "order_id", include: ["order id", "order no", "order num", "invoice no", "invoice id", "receipt"], exclude: ["date", "status", "total", "qty", "tag", "type"] },
  { key: "customer_id", include: ["email", "customer id", "buyer id", "client id", "phone", "mobile"], exclude: ["shipping", "store", "support"] },
  { key: "order_date", include: ["order date", "created at", "paid at", "invoice date", "purchase date", "sale date", "timestamp"], exclude: ["cancel", "refund", "birth", "updated"] },
  { key: "sku", include: ["sku", "stock code", "product code", "item code", "article code", "barcode"], exclude: ["name", "title"] },
  { key: "product_name", include: ["product name", "lineitem name", "item name", "product title", "item title", "description"], exclude: ["category", "code", "id"] },
  { key: "price", include: ["unit price", "lineitem price", "sale price", "selling price", "item price", "product price", "mrp", "price"], exclude: ["compare", "cost", "total", "tax", "shipping", "discount"] },
  { key: "qty", include: ["quantity", "qty", "units"], exclude: ["inventory", "stock", "available", "refund"] },
  { key: "unit_cost", include: ["unit cost", "cogs", "cost per", "cost price", "landing cost"], exclude: ["shipping", "item cost"] },
  { key: "category", include: ["category", "product type", "vendor", "department", "collection"], exclude: [] },
  { key: "traffic_source", include: ["utm", "traffic", "channel", "referring", "acquisition"], exclude: [] },
  { key: "discount_amount", include: ["discount amount", "total discount", "coupon amount"], exclude: ["%", "pct", "percent"] },
  { key: "discount_percent", include: ["discount %", "discount pct", "discount percent", "promo %"], exclude: ["amount"] },
  { key: "customer_country", include: ["country"], exclude: ["code"] },
];

function norm(s) {
  return String(s || "")
    .replace(/^\uFEFF/, "")
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./#]+/g, " ")
    .trim();
}

export function detectPlatform(headers) {
  const norms = new Set((headers || []).map(norm));
  const shopifySignals = ["lineitem name", "lineitem price", "lineitem quantity", "lineitem sku", "financial status"];
  if (shopifySignals.filter((s) => norms.has(s)).length >= 2) {
    return { id: "shopify", label: PLATFORM_LABELS.shopify };
  }
  const wooSignals = ["billing email", "item name", "order number", "item cost", "order status"];
  if (wooSignals.filter((s) => norms.has(s)).length >= 2) {
    return { id: "woocommerce", label: PLATFORM_LABELS.woocommerce };
  }
  const kaggleSignals = ["invoiceno", "stockcode", "invoicedate", "unitprice", "customerid"];
  if (kaggleSignals.filter((s) => norms.has(s)).length >= 3) {
    return { id: "kaggle_retail", label: PLATFORM_LABELS.kaggle_retail };
  }
  return { id: "custom", label: PLATFORM_LABELS.custom };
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

export function parseCsvPreview(text, maxPreviewRows = 5) {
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
    detectedPlatform: detectPlatform(headers),
  };
}

export function fillDownPreviewRows(rows, mapping) {
  const seen = new Map();
  return (rows || []).map((row) => {
    const orderId = mapping.order_id ? (row[mapping.order_id] || "").trim() : "";
    const rawCustomer = mapping.customer_id ? (row[mapping.customer_id] || "").trim() : "";
    const rawDate = mapping.order_date ? (row[mapping.order_date] || "").trim() : "";
    const prev = orderId ? seen.get(orderId) : null;
    const customer = rawCustomer || prev?.customer || "";
    const orderDate = rawDate || prev?.orderDate || "";
    if (orderId) {
      seen.set(orderId, { customer, orderDate });
    }
    return {
      ...row,
      __customer: customer,
      __customerInherited: !rawCustomer && Boolean(prev?.customer),
      __date: orderDate,
      __dateInherited: !rawDate && Boolean(prev?.orderDate),
    };
  });
}

function sniffUnmappedByValues(headers, sampleRows, mapping, usedCols) {
  if (!sampleRows || sampleRows.length === 0) return;

  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const dateRe = /^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4})/;

  if (!mapping.customer_id) {
    for (const h of headers) {
      if (usedCols.has(h)) continue;
      const vals = sampleRows.map((r) => (r[h] || "").trim()).filter(Boolean);
      if (vals.length > 0 && vals.filter((v) => emailRe.test(v)).length / vals.length >= 0.6) {
        mapping.customer_id = h;
        usedCols.add(h);
        break;
      }
    }
  }

  if (!mapping.order_date) {
    for (const h of headers) {
      if (usedCols.has(h)) continue;
      const nh = norm(h);
      if (nh.includes("cancel") || nh.includes("refund")) continue;
      const vals = sampleRows.map((r) => (r[h] || "").trim()).filter(Boolean);
      if (vals.length > 0 && vals.filter((v) => dateRe.test(v)).length / vals.length >= 0.6) {
        mapping.order_date = h;
        usedCols.add(h);
        break;
      }
    }
  }
}

export function autoMapColumns(headers, preset = "auto", savedMapping = null, sampleRows = []) {
  const headerByNorm = new Map();
  for (const h of headers) {
    const nh = norm(h);
    if (nh && !headerByNorm.has(nh)) {
      headerByNorm.set(nh, h);
    }
  }

  const effectivePreset =
    preset === "auto" ? detectPlatform(headers).id : preset;
  const presetMap = ALIASES[effectivePreset] || ALIASES.auto;
  const fallbackMap = ALIASES.auto;
  const mapping = {};
  const usedCols = new Set();

  // Pass 1: saved mapping for this store (only if headers still match)
  for (const field of CANONICAL_FIELDS) {
    const k = field.key;
    if (savedMapping?.[k] && headers.includes(savedMapping[k]) && !usedCols.has(savedMapping[k])) {
      mapping[k] = savedMapping[k];
      usedCols.add(savedMapping[k]);
    }
  }

  // Pass 2: exact normalized alias match (platform preset first, then universal)
  for (const field of CANONICAL_FIELDS) {
    const k = field.key;
    if (mapping[k]) continue;
    const candidates = [...(presetMap[k] || []), ...(fallbackMap[k] || [])];
    for (const alias of candidates) {
      const found = headerByNorm.get(norm(alias));
      if (found && !usedCols.has(found)) {
        mapping[k] = found;
        usedCols.add(found);
        break;
      }
    }
  }

  // Pass 3: fuzzy keyword match for custom merchant headers
  for (const rule of FUZZY_RULES) {
    if (mapping[rule.key]) continue;
    for (const h of headers) {
      if (usedCols.has(h)) continue;
      const nh = norm(h);
      if (rule.exclude.some((ex) => nh.includes(ex))) continue;
      if (rule.include.some((inc) => nh.includes(inc))) {
        mapping[rule.key] = h;
        usedCols.add(h);
        break;
      }
    }
  }

  // Pass 4: content-based sniffing for email & date if still unmatched
  sniffUnmappedByValues(headers, sampleRows, mapping, usedCols);

  return mapping;
}
