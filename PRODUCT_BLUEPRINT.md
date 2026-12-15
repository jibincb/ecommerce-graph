# Store Insights — Complete Product, Graph Architecture & Commercialization Blueprint

> **Purpose of this document:** Full technical, algorithmic, UX, and go-to-market specification of the **D2C Gateway SKU & Bundle Intelligence** platform—covering everything built today, how every graph algorithm works, who the target customer is, why it is fundamentally different from standard e-commerce analytics dashboards, and the exact roadmap required to elevate it from an engineering MVP into a polished, commercial SaaS product.

---

## 1. Product Vision & What Makes It Different From a Normal Website

### The Problem With Normal E-Commerce Analytics
Standard tools (**Shopify Analytics, Google Analytics 4, Triple Whale, Meta Ads Manager, Klaviyo basic reports**) answer **flat, aggregate SQL questions**:
* *"Which product generated the most revenue this month?"*
* *"What is my overall repeat customer rate?"*
* *"Which products are frequently in the same cart?"*

Because they model data as disconnected tables (`orders`, `customers`, `products`), they miss **sequential causality, structural customer overlap, and multi-hop behavior**. A merchant often pours Meta/TikTok ad spend into their highest-revenue SKU—only to discover months later that buyers of that SKU never come back, while a modest \$18 cleanser quietly turns 78% of first-time buyers into 3-order VIPs.

### How This Product Is Fundamentally Different
**Store Insights** models a store as a **heterogeneous bipartite + sequential Neo4j graph** connecting `Customer`, `Product`, `OrderLine`, and `Channel` nodes:

| Dimension | Normal E-Commerce Dashboard | Store Insights (Graph Intelligence) |
| :--- | :--- | :--- |
| **Ad-Entry Product Selection** | Ranks by gross 1st-order sales volume | Ranks by **Article Rank on sequential repeat journeys** weighted by downstream margin & return quality, plus outputs **Max Profitable CPA** (`max_cpa_ltv`) |
| **Bundle Discovery** | Only sees items already bought in the *same* cart | Compares **Node Similarity (Jaccard)** across *all* orders against `CO_PURCHASED` same-cart counts to uncover **"Missed Cross-Order Bundles"** |
| **Email Timing** | Generic guesswork ("Send upsell after 14 days") | Computes exact **median inter-order gap (`median_days_between`)** per transition pair and **replenishment cycle (`median_reorder_days`)** per SKU |
| **Cross-Category Expansion** | Flat category breakdown | Runs **Betweenness Centrality** to identify **Bridge SKUs** that connect separate customer persona clusters |
| **VIP Prediction** | Waits until a customer has spent \$200+ or placed 3+ orders | Uses **Customer-to-Customer structural similarity** (`future_vip_score`) to spot 1-order buyers who match VIP purchase + channel patterns right after Order #1 |
| **Return & Toxic SKU Guard** | Often inflates gross ROAS before refunds hit | Tracks `RETURNED` edges, `return_rate`, and `avg_rating` to flag **Toxic SKUs** and penalize their gateway score |
| **Channel ROI** | Measures 1st-order ROAS / CPA | Connects `Channel → Customer → Orders` to show which channels & discount tiers produce **VIP repeaters vs. 1-and-done coupon churners** |

---

## 2. System Architecture & Tech Stack

### 2.1 High-Level Stack
* **Frontend SPA (`frontend/`):** React 19 + Vite 8 + Tailwind CSS v4 + `lucide-react` (`App.jsx`, `csvMapper.js`, `index.css`).
* **Backend API (`main.py`, `auth.py`):** FastAPI + Pydantic v2 + Uvicorn.
* **Graph Processing & Ingestion (`graph_pipeline.py`, `seed_and_load.py`):** Pure Python CSV/XLSX parser, deterministic local GDS-compatible graph engine, and batched Cypher persistence.
* **Managed Batch GDS (`run_gds.py`):** Neo4j `graphdatascience` (`GdsSessions`, Aura API credentials, 2GB Aura GDS session).
* **Database:** Single Neo4j AuraDB instance, logically multi-tenant via `store_id` partitioning, composite uniqueness keys (`<store_id>:<id>`), and `store_id` property indexes.

### 2.2 Security & Multi-Tenancy Model (`auth.py`)
* **Password Hashing:** Python stdlib `hashlib.scrypt` (`n=16384, r=8, p=1`) with a 16-byte random hex salt (`secrets.token_hex(16)`), verified with `hmac.compare_digest`.
* **Session Tokens:** Stateless HMAC-SHA256 signed Bearer tokens (`base64url(payload).base64url(sig)`), 72-hour expiration (`expires_seconds = 259200`), signed with `AUTH_SECRET` (or deterministic fallback derived from DB env vars in dev).
* **Enforcement:** `AUTH_REQUIRED` defaults to `true` (every read/write store route requires a valid Bearer token unless `AUTH_REQUIRED=false` is explicitly configured).
* **Store Access Control (`ensure_store_access`):**
  * Checks `(:User {email})-[:CAN_ACCESS]->(:Store {store_id})`.
  * When `allow_create=True` (registration, store creation, or CSV upload), users can create a new store or claim an unowned seeded store (`has_owner == False`). Once a store has at least one owner, other users receive `403 Forbidden` unless explicitly shared via `POST /stores/{store_id}/share`.
  * Optional `X-API-Key` header check (`API_KEY` env var) protects ingestion, GDS batch, and attribution write endpoints.

---

## 3. Complete Neo4j Graph Data Model

### 3.1 Constraints & Indexes (`ensure_store_indexes`)
* **Uniqueness Constraints:**
  * `product_key`: `(p:Product) REQUIRE p.key IS UNIQUE` (`"<store_id>:<SKU>"`)
  * `customer_key`: `(c:Customer) REQUIRE c.key IS UNIQUE` (`"<store_id>:<CUSTOMER_ID>"`)
  * `order_line_key`: `(o:OrderLine) REQUIRE o.key IS UNIQUE` (`"<store_id>:<ORDER_ID>:<SKU>"`)
  * `channel_key`: `(ch:Channel) REQUIRE ch.key IS UNIQUE` (`"<store_id>:<CHANNEL>"`)
  * `user_email`: `(u:User) REQUIRE u.email IS UNIQUE`
  * `store_id_unique`: `(s:Store) REQUIRE s.store_id IS UNIQUE`
* **Multi-Tenant Query Indexes:**
  * `product_store_id`, `customer_store_id`, `order_line_store_id`, `channel_store_id`, `attribution_store_id`.

### 3.2 Node Labels & Exact Properties
1. **`:Product`**
   * *Identity & Pricing:* `key`, `store_id`, `sku`, `name`, `category`, `price`, `cost`, `margin`, `margin_pct`, `cost_estimated`, `inventory_qty`.
   * *First-Order & LTV:* `first_order_buyers`, `first_order_repeat_buyers`, `first_order_repeat_rate`, `avg_first_buyer_ltv`, `max_cpa_first_order`, `max_cpa_ltv`.
   * *Replenishment:* `reorder_count`, `reorder_customers`, `avg_reorder_days`, `median_reorder_days`.
   * *Quality & Returns:* `return_count`, `return_rate`, `avg_rating`, `rating_count`, `toxic_warning`.
   * *Graph Scores:* `gateway_score`, `first_order_gateway_score`, `persona_cluster`, `bridge_score`, `cross_persona_links`, `is_bridge_sku`.
2. **`:Customer`**
   * *Identity & Spend:* `key`, `store_id`, `customer_id`, `first_order_date`, `last_order_date`, `order_count`, `total_spend`, `total_margin`, `avg_order_value`, `first_order_sku`.
   * *Segmentation & Churn:* `segment` (`vip_repeat` >= 3 orders, `repeat` == 2 orders, `one_and_done` == 1 order, `returned_only` == 0 kept orders), `persona_cluster`, `days_since_last_order`, `expected_reorder_days`, `churn_risk` (`high`, `medium`, `low`).
   * *Acquisition & Predictive:* `traffic_source`, `avg_discount_pct`, `customer_country`, `return_count`, `future_vip_score`, `future_vip_reason`.
3. **`:OrderLine`** (Idempotent order ledger powering `append` merges, cohort comparison, and multi-hop journeys)
   * `key`, `store_id`, `order_id`, `customer_id`, `order_date`, `sku`, `product_name`, `category`, `price`, `cost`, `cost_estimated`, `qty`, `is_returned`, `traffic_source`, `discount_percent`, `rating`, `inventory_qty`, `customer_country`.
4. **`:Channel`**
   * `key`, `store_id`, `name`, `customers`, `vip_count`, `repeat_count`, `one_and_done_count`, `vip_rate`, `repeat_rate`, `avg_ltv`, `total_revenue`, `avg_discount_pct`, `returns`.
5. **`:User` & `:Store`**
   * `:User`: `email`, `name`, `role` (`merchant` | `agency` | `admin`), `password_hash`, `created_at`.
   * `:Store`: `store_id`.
6. **`:AttributionEvent`**
   * `event_id`, `store_id`, `event_type` (`impression` | `click` | `conversion`), `source` (`gateway_ad` | `bundle_offer` | `replenishment_flow` | `cart_upsell`), `sku`, `bundle_skus`, `revenue`, `created_at`.

### 3.3 Relationships
* `(:Product)-[:PURCHASED_BY {total_qty, order_count, total_spend}]->(:Customer)` — non-returned orders.
* `(:Customer)-[:RETURNED {returns, total_qty}]->(:Product)` — returned line items.
* `(:Product)-[:CO_PURCHASED {same_cart_orders}]->(:Product)` — pairs appearing in the same `order_id`.
* `(:Product)-[:FOLLOWED_FROM {transitions, first_order_transitions, downstream_revenue, downstream_margin, ltv_weight, avg_days_between, median_days_between}]->(:Product)` — points **`Later -> Earlier`** across consecutive customer orders (`later != earlier`) so rank flows toward the earlier Gateway SKU.
* `(:Product)-[:REORDERED {reorders, unique_customers, avg_days_between, median_days_between}]->(:Product)` — self-loops when the same SKU is purchased again in a later order.
* `(:Product)-[:SIMILAR_BUNDLE {score}]->(:Product)` — Jaccard buyer-overlap affinity (`score >= 0.15`, `top_k = 5`).
* `(:Customer)-[:ACQUIRED_VIA]->(:Channel)` — first-order acquisition channel.
* `(:User)-[:CAN_ACCESS {role}]->(:Store)` — tenant permissions.

---

## 4. Algorithms Used & What Business Decisions They Power

### 4.1 Article Rank (`gateway_score`, `first_order_gateway_score`)
* **Where:** `_article_rank` in `graph_pipeline.py` and `gds.article_rank.write` in `run_gds.py`.
* **How it works:** Runs on `FOLLOWED_FROM` (`Later -> Earlier`) with damping `0.85`. Unlike standard PageRank, Article Rank divides outgoing weight by `(out_weight_sum[src] + avg_out_degree)` so products bought after one noisy low-degree item don't get artificially inflated.
* **Edge weight (`ltv_weight`):**
  $$\text{ltv\_weight} = \left(\text{transitions} + \frac{\text{downstream\_margin}}{50.0}\right) \times \max(0.25,\; 1 - \text{return\_rate})$$
* **Why two scores:** `gateway_score` captures overall repeat power across all orders; `first_order_gateway_score` isolates strictly **Order 1 → Order 2** transitions so merchants know which product works best as a **cold-traffic paid ad hook**.

### 4.2 Node Similarity (`SIMILAR_BUNDLE`) & Hidden Bundle Detection
* **Where:** `compute_local_graph_analytics` (`graph_pipeline.py`) and `gds.node_similarity.write` (`run_gds.py`).
* **How it works:** Computes pairwise **Jaccard similarity** on the bipartite `Product -> Customer` graph (`|Buyers(A) ∩ Buyers(B)| / |Buyers(A) ∪ Buyers(B)|`, cutoff `0.15`, `top_k = 5`).
* **Business insight (`hidden_cross_order_bundle` vs. `frequent_same_cart_bundle`):** Pairs with high `SIMILAR_BUNDLE` score but `same_cart_orders <= 2` are **Missed Opportunities**—the exact same customers want both items, just across separate orders. Selling them together at a 12% bundle discount lifts AOV and locks in retention immediately.

### 4.3 Community Detection / Louvain (`persona_cluster` & 3-Step Routine Kits)
* **Where:** `_detect_communities` (`graph_pipeline.py`) and `gds.louvain.write` (`run_gds.py`).
* **How it works:** Greedy modularity optimization on the weighted `SIMILAR_BUNDLE` network clusters products into cohesive buyer-persona ecosystems (`0..K-1`). Customers are then assigned their dominant cluster via most-purchased SKU quantity.
* **Business decision:**
  * Powers segmented Meta lookalike & Klaviyo campaign exports (`GET /exports/meta-audiences?persona_id=...`).
  * Powers **3-Step Routine Kits** (`GET /bundles/kits`), combining the highest-scoring 3-SKU combination inside each cluster at a 15% kit discount with net-margin verification.

### 4.4 Betweenness Centrality (`bridge_score`, `is_bridge_sku`)
* **Where:** `_betweenness_centrality` (Brandes' shortest-path algorithm in `graph_pipeline.py`) and `gds.betweenness.write` (`run_gds.py`).
* **How it works:** Measures how often a product lies on shortest paths between other products across the combined `SIMILAR_BUNDLE` + `FOLLOWED_FROM` graph, paired with `cross_persona_links` (neighbors in different Louvain clusters).
* **Business decision:** Identifies **Bridge SKUs** (e.g., an essentials lip balm or daily vitamin gummy) that pull single-category buyers across into a second product line—crucial because multi-category buyers retain significantly longer.

### 4.5 Customer-to-Customer Similarity (`future_vip_score`)
* **Where:** `_score_future_vips` (`graph_pipeline.py`).
* **How it works:** Builds a trait set `{sku:..., ch:...}` for every `vip_repeat` (`order_count >= 3`) buyer. Each `one_and_done` buyer is scored against the VIP cohort via top-5 average Jaccard similarity (`75%` weight) plus a Gateway SKU bonus (`25%` weight).
* **Business decision:** Flags **Hidden Future VIPs** right after their first order so brands can trigger high-touch welcome/second-order incentives before the customer forgets the brand.

### 4.6 Temporal Cadence, Churn Risk & Multi-Hop Journeys
* **Cadence & Churn:** Each `FOLLOWED_FROM` and `REORDERED` relationship stores `avg_days_between` and `median_days_between`. Customers compare `days_since_last_order / expected_reorder_days` (`>= 1.5` = `high`, `>= 1.0` = `medium`, `< 1.0` = `low`).
* **Multi-Hop Journeys (`GET /journeys/{sku}`):** Reconstructs chronological 3-order paths (`Order 1 → Order 2 → Order 3`) from `:OrderLine` to show exact path share and drop-off between hops.
* **Size / Tier Upgrade Paths (`GET /insights/upgrades`):** Finds `FOLLOWED_FROM` pairs where `later.price > earlier.price` (within the same category or from entry SKUs `<= $25`) to reveal starter-to-full-size graduation paths.

### 4.7 Net-Value Guardrails (CAC Ceiling, Toxic SKUs & Stockout Protection)
* **Max Profitable CPA:** `max_cpa_first_order = margin` and `max_cpa_ltv = avg_first_buyer_ltv * margin_pct`.
* **Toxic SKU Warning:** Flags `toxic_warning = true` when `return_rate >= 15%` or `avg_rating < 3.0`, and discounts `ltv_weight` accordingly.
* **Stockout Swap (`POST /recommend/cart`):** Excludes items already in cart, items already bought by `customer_id`, and items where `inventory_qty <= 0`.

### 4.8 Revenue Opportunity Estimator (`GET /insights/opportunity`)
Computes conservative directional upside from store state:
* `bundle_upside = one_and_done * 0.15 * avg_missed_bundle_price`
* `winback_upside = high_churn * 0.20 * avg_aov`
* `refill_upside = historical_refill_revenue * 0.25`

---

## 5. Data Ingestion & Real-World Spreadsheet Compatibility

### Supported Formats & Auto-Detected Presets
* **File types:** `.csv` (auto-sniffs `,`, `;`, `\t`, `|`, strips UTF-8 BOM, handles RFC-4180 quotes) and `.xlsx` (parsed with pure Python stdlib `zipfile` + `xml.etree.ElementTree`).
* **Minimum required concepts:** `order_id`, `customer_id`, `order_date`, `price`, `qty`, plus **either** `sku` or `product_name`.
* **Built-in Presets (`csvMapper.js` & `COLUMN_ALIASES`):**
  * **Auto-detect** (generic + Kaggle Shopify ML/EDA `product_id`, `product_price`, `discounted_price`, `is_returned`, `profit`)
  * **Shopify Orders Export** (`Name`, `Email`, `Created at`, `Lineitem sku`, `Lineitem name`, `Lineitem price`, `Lineitem quantity`, forward-filling blank `Email`/`Created at` on multi-line orders, skipping `Cancelled at`/`refunded`/`voided`)
  * **WooCommerce Export** (`Order Number`, `Customer Email`, `Order Date`, `Item Name`, `Item Cost`)
  * **Kaggle / UCI Online Retail** (`InvoiceNo`, `StockCode`, `Description`, `Quantity`, `InvoiceDate`, `UnitPrice`, `CustomerID`, `Country`)
* **Flexible formatting:** Currency strings (`$18.00`, `1,240.50`), ISO timestamps, `MM/DD/YYYY`, `DD/MM/YYYY`, Excel serial dates, optional `unit_cost` (derived from `profit` if present, else 35% cost ratio fallback).
* **Import Modes:**
  * `replace`: Clears existing `Product`, `Customer`, `OrderLine`, `Channel` for `store_id` and rebuilds.
  * `append`: Loads existing `:OrderLine` ledger, deduplicates by `(order_id, sku)`, merges new/updated rows, and recomputes all graph metrics across combined history.
* **Client-side mapping persistence:** Column mappings save in `localStorage` per `store_id`.

---

## 6. Complete API Endpoint Reference (`main.py`)

* **Auth & Tenant Management:**
  * `POST /auth/register`, `POST /auth/login`, `GET /auth/me`
  * `GET /stores`, `POST /stores`, `POST /stores/{store_id}/share`
* **Merchandising & Graph Intelligence:**
  * `GET /gateway-skus?sort_by=gateway_score|first_order|ltv|margin|bridge`
  * `GET /bridge-skus`
  * `GET /bundles`, `GET /bundles/kits`
  * `GET /replenishment`
  * `GET /insights/opportunity`, `GET /insights/cohort-compare`, `GET /insights/upgrades`
  * `GET /journeys/{sku}`
* **Recommendations & Customer Segments:**
  * `GET /recommend/{sku}`, `POST /recommend/cart`
  * `GET /personas`, `GET /customers/segments`, `GET /customers/future-vips`, `GET /channels`
* **Ingestion, Batch GDS, Exports & Attribution:**
  * `POST /ingest/parse-excel`, `POST /ingest/csv`, `POST /pipeline/run-gds`
  * `GET /exports/klaviyo`, `GET /exports/meta-audiences`, `GET /exports/audit-report`
  * `POST /attribution/events`, `GET /attribution/summary`

---

## 7. Target Customers, Positioning & Go-To-Market

### Primary Ideal Customer Profile (ICP)
* **D2C Consumables & Routine Brands** on Shopify: **Skincare, Haircare, Supplements/Vitamins, Pet Food/Treats, Coffee/Tea, Cosmetics, Baby Care**.
* **Scale:** \$500K–\$15M ARR, **15–250 SKUs**, **3,000+ orders**, repeat customer rate $\ge 20\%$, already spending on Meta/TikTok Ads and Klaviyo.
* **Non-fit verticals:** One-off durable goods (mattresses, furniture, large appliances) with minimal repeat order chains.

### Fastest Early-Revenue ICP (Agency Wedge)
* **Retention / Klaviyo & Paid Social Agencies** managing 5–30 Shopify D2C brands. They can use multi-store workspaces immediately to run 5-minute prospect audits and optimize client flows without waiting on Shopify App Store approval.

### Recommended Commercialization Path
1. **Stage 1 — One Shared Multi-Tenant Software Sold as a Productized Service / Agency Platform (\$300–\$1,000/mo per brand or \$299–\$599/mo per agency):** Lead with a *"Free 5-Minute Repeat Revenue Audit"* using the brand's CSV export + Executive Audit Report.
2. **Stage 2 — Self-Serve Subscription SaaS (\$79 / \$199 / \$499/mo tiered by monthly order volume):** Unlocked once automated Shopify + Klaviyo OAuth syncs are live.

---

## 8. Gap Analysis: How to Turn This MVP Into a Commercial Product

Even with strong backend algorithms, the current codebase still looks and feels like an MVP for **four clear reasons**. Fixing these transforms it into a polished, sellable product:

### 8.1 UI / UX & Design Architecture Gaps (Why It Visually Feels Like an MVP)
1. **Monolithic Frontend (`App.jsx` ~2,300 lines):** Everything lives in one file with basic utility styling and no component library, sidebar navigation, breadcrumb workspace chrome, or dedicated sub-pages.
   * *Product Upgrade:* Split into structured feature modules (`src/pages/Overview.jsx`, `Products.jsx`, `Bundles.jsx`, `Customers.jsx`, `JourneyExplorer.jsx`, `Settings.jsx`) with a persistent left sidebar, top store-switcher + global date picker, and cohesive visual hierarchy.
2. **No "Executive Overview" Home Dashboard:** Landing directly on a product list forces the user to hunt across 5 tabs.
   * *Product Upgrade:* Add an **Overview** landing tab with KPI trend cards, cohort comparison chart, top 3 recommended actions of the week ("Do This Next"), and a revenue-at-risk summary.
3. **Basic SVG Graph & Plain Tables:** The current `380×190` SVG box in `ProductGraphExplorer` only draws 1-hop straight lines without zoom, tooltips, cluster coloring, or multi-hop node expansion, and tables lack search, pagination, sorting, and CSV export buttons on every table.
   * *Product Upgrade:* Build a full interactive Graph Canvas (cluster color-coding, node sizing by revenue/gateway score, edge thickness by transitions, hover cards, 2-hop expansion) and searchable/sortable data tables with skeleton loaders and toast notifications.
4. **No In-App Store Settings / Team Sharing UI:** `POST /stores` and `POST /stores/{store_id}/share` exist in `main.py`, but there is no UI modal/page for creating a new store, inviting team members/clients, or managing API keys.
5. **No Onboarding Checklist:** After registration, a new user sees a blank CSV box instead of a guided 3-step setup (*1. Create Store → 2. Connect Shopify or Upload Orders → 3. Export Klaviyo Flows / Install Cart Widget*).

### 8.2 Integrations & Automation Gaps (Critical for Retention)
1. **Shopify One-Click OAuth & Webhooks:** Replace manual CSV exports with automated historical backfill + real-time incremental sync on `orders/paid`, `refunds/create`, and `inventory_levels/update`.
2. **Direct Klaviyo Push:** Sync `future_vip_score`, `churn_risk`, `expected_reorder_days`, and `recommended_next_sku` directly onto Klaviyo customer profiles via API instead of manual CSV imports.
3. **Direct Meta Custom Audiences / CAPI Sync:** Push Louvain persona cohorts and VIP seed lists directly to Meta Ads Manager.
4. **Embeddable Storefront Cart Drawer App Block:** Package `POST /recommend/cart` as a Shopify Theme App Extension / lightweight JS snippet that automatically fires `POST /attribution/events` on impression, click, and purchase.

### 8.3 Backend Scale, Security & Reliability Gaps
1. **Asynchronous Background Job Queue:** `POST /ingest/csv` runs synchronously in the web request (`load_store_order_lines` + full Python analytics + Neo4j writes). At 50,000+ lines, HTTP requests will time out.
   * *Product Upgrade:* Move ingestion and Aura GDS runs to background workers (e.g., ARQ + Redis or Celery) with `GET /jobs/{job_id}` progress polling in the UI.
2. **Auth Hardening:** Add refresh tokens / token revocation, password reset emails, email verification, role-based permissions (`owner` vs. `viewer` enforcement on write routes), strict `CORS` origin allowlists instead of `"*"`, and API rate limiting.
3. **Billing & Usage Metering:** Add Stripe Checkout + Webhook subscription tiers (plan limits on stores, monthly order volume, and Aura GDS refreshes), persisted in Postgres or Neo4j `:Subscription` nodes.
4. **Global Date Filtering:** Currently `cohort-compare` slices by date, while `gateway-skus`, `bundles`, and `channels` reflect all-time data. Add date-windowed projections so the entire dashboard filters dynamically by `Last 30d / 90d / 180d / All time`.
5. **Real Integration Tests & Observability:** Add Dockerized Neo4j integration tests in CI (current 13 unit tests mock the Neo4j driver), structured logging, Sentry error tracking, and health/latency metrics.

---

## 9. Included Test & Seed Files in Workspace

* **Generated D2C Synthesized Datasets (6-Month Base + Month-7 Incremental):**
  * `synthesized_d2c_orders.csv` & `synthesized_d2c_orders.xlsx` (1,109 rows, 360 customers, 16 SKUs across 4 categories, generated by `generate_synthesized_dataset.py`)
  * `synthesized_d2c_month7_append.csv` (115 rows with 5 overlapping rows + 110 new July rows for testing `append` deduplication and cohort deltas)
* **Shopify-Format Messy Spreadsheets:**
  * `sample_shopify_orders.csv` & `sample_shopify_orders.xlsx` (259 rows with Shopify headers, `$` prices, mixed dates, blank repeated order fields, and cancelled/refunded rows, generated by `generate_test_spreadsheet.py`)
* **Default Seed File:**
  * `sample_orders.csv` (575 rows generated by `seed_and_load.py`)
