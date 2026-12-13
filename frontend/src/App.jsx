import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Download,
  Loader2,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Upload,
} from "lucide-react";
import {
  DEMO_ATTRIBUTION,
  DEMO_BUNDLES,
  DEMO_CUSTOMER_SEGMENTS,
  DEMO_GATEWAY_SKUS,
  DEMO_KITS,
  DEMO_PERSONAS,
  DEMO_REPLENISHMENT,
  demoCartRecommendations,
  demoRecommendation,
} from "./demoData";

const ENV_API_URL = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const TABS = [
  { id: "products", label: "Starter products" },
  { id: "bundles", label: "Bundle ideas" },
  { id: "replenishment", label: "Replenishment" },
  { id: "groups", label: "Customer groups" },
  { id: "operations", label: "Data & exports" },
];

const SORT_OPTIONS = [
  { id: "gateway_score", label: "Repeat score" },
  { id: "first_order", label: "1st-order repeat %" },
  { id: "ltv", label: "Downstream margin" },
  { id: "margin", label: "Unit margin" },
];

const DEMO = {
  skus: DEMO_GATEWAY_SKUS,
  bundles: DEMO_BUNDLES,
  kits: DEMO_KITS,
  personas: DEMO_PERSONAS,
  replenishment: DEMO_REPLENISHMENT,
  segments: DEMO_CUSTOMER_SEGMENTS,
  attribution: DEMO_ATTRIBUTION,
  stores: [{ store_id: "default", products: 14, customers: 180 }],
};

const money = (value) => `$${Number(value || 0).toFixed(2)}`;
const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;
const cleanUrl = (url) => url.trim().replace(/\/+$/, "");

function downloadCsvFile(filename, headers, rows) {
  const escape = (v) => {
    const str = v == null ? "" : String(v);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(",")),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [isLive, setIsLive] = useState(Boolean(ENV_API_URL));
  const [urlInput, setUrlInput] = useState(ENV_API_URL || "http://127.0.0.1:8000");
  const [apiUrl, setApiUrl] = useState(cleanUrl(urlInput));
  const [apiKey, setApiKey] = useState("");
  const [storeId, setStoreId] = useState("default");
  const [sortBy, setSortBy] = useState("gateway_score");
  const [reloadKey, setReloadKey] = useState(0);

  const [liveData, setLiveData] = useState(null);
  const [demoAttribution, setDemoAttribution] = useState(DEMO_ATTRIBUTION);
  const [result, setResult] = useState({ key: null, error: "" });
  const [slowKey, setSlowKey] = useState(null);

  const requestKey = `${apiUrl}|${storeId}|${sortBy}|${reloadKey}`;
  const settled = result.key === requestKey;
  const loading = isLive && Boolean(apiUrl) && !settled;
  const wakingUp = loading && slowKey === requestKey;
  const error = !isLive
    ? ""
    : !apiUrl
      ? "Enter your API address, then select Connect."
      : settled
        ? result.error
        : "";

  const [tab, setTab] = useState("products");
  const [pickedSku, setPickedSku] = useState(null);

  const sortedDemoSkus = useMemo(() => {
    const copy = [...DEMO.skus];
    if (sortBy === "first_order") {
      copy.sort((a, b) => b.first_order_repeat_rate - a.first_order_repeat_rate);
    } else if (sortBy === "ltv") {
      copy.sort((a, b) => b.downstream_margin - a.downstream_margin);
    } else if (sortBy === "margin") {
      copy.sort((a, b) => b.margin - a.margin);
    } else {
      copy.sort((a, b) => b.gateway_score - a.gateway_score);
    }
    return copy;
  }, [sortBy]);

  const data = isLive
    ? liveData
    : { ...DEMO, skus: sortedDemoSkus, attribution: demoAttribution };
  const skus = data?.skus ?? [];
  const selected = skus.find((p) => p.sku === pickedSku) || skus[0];

  useEffect(() => {
    if (!isLive || !apiUrl) return;

    const key = `${apiUrl}|${storeId}|${sortBy}|${reloadKey}`;
    const controller = new AbortController();
    const wakeTimer = setTimeout(() => setSlowKey(key), 3500);
    const qs = `store_id=${encodeURIComponent(storeId)}`;

    const get = async (path) => {
      const sep = path.includes("?") ? "&" : "?";
      const res = await fetch(`${apiUrl}${path}${sep}${qs}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`${path} returned status ${res.status}`);
      return res.json();
    };

    Promise.all([
      get(`/gateway-skus?sort_by=${encodeURIComponent(sortBy)}`),
      get("/bundles"),
      get("/bundles/kits"),
      get("/personas"),
      get("/replenishment"),
      get("/customers/segments"),
      get("/attribution/summary"),
      fetch(`${apiUrl}/stores`, { signal: controller.signal }).then((r) =>
        r.ok ? r.json() : [{ store_id: storeId }]
      ),
    ])
      .then(
        ([
          skusData,
          bundles,
          kits,
          personas,
          replenishment,
          segments,
          attribution,
          stores,
        ]) => {
          setLiveData({
            skus: skusData,
            bundles,
            kits,
            personas,
            replenishment,
            segments,
            attribution,
            stores,
          });
          setResult({ key, error: "" });
        }
      )
      .catch((err) => {
        if (controller.signal.aborted) return;
        setResult({
          key,
          error: `Couldn't load data from ${apiUrl}. If the server was asleep, wait 30 seconds and try again. (${err.message})`,
        });
      })
      .finally(() => clearTimeout(wakeTimer));

    return () => {
      clearTimeout(wakeTimer);
      controller.abort();
    };
  }, [isLive, apiUrl, storeId, sortBy, reloadKey]);

  const connect = (event) => {
    event.preventDefault();
    const next = cleanUrl(urlInput);
    if (next !== apiUrl) setLiveData(null);
    setApiUrl(next);
    setReloadKey((k) => k + 1);
  };

  const storeOptions = useMemo(() => {
    const ids = new Set(["default", storeId]);
    for (const s of data?.stores || []) {
      if (s.store_id) ids.add(s.store_id);
    }
    return Array.from(ids);
  }, [data?.stores, storeId]);

  return (
    <div className="min-h-screen font-sans antialiased">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-bold">Store insights</h1>
            <p className="text-sm text-muted">What to sell first, next and together</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isLive && (
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted">Store</span>
                <select
                  value={storeId}
                  onChange={(e) => {
                    setStoreId(e.target.value);
                    setReloadKey((k) => k + 1);
                  }}
                  className="rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm font-medium"
                >
                  {storeOptions.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div
              role="group"
              aria-label="Data source"
              className="inline-flex rounded-full border border-line bg-page p-1"
            >
              {[
                [false, "Sample data"],
                [true, "Live data"],
              ].map(([live, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={isLive === live}
                  onClick={() => {
                    setIsLive(live);
                    setReloadKey((k) => k + 1);
                  }}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                    isLive === live ? "bg-pine text-white" : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {isLive && !ENV_API_URL && (
          <form onSubmit={connect} className="flex flex-wrap items-center gap-2">
            <label htmlFor="api-url" className="text-sm font-medium">
              API address
            </label>
            <input
              id="api-url"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://your-service.onrender.com"
              className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm sm:max-w-sm"
            />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Optional API key"
              aria-label="Optional API key"
              className="w-40 rounded-lg border border-line bg-white px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-pine disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "motion-safe:animate-spin" : ""}`} />
              {loading ? "Connecting" : "Connect"}
            </button>
          </form>
        )}

        {wakingUp && (
          <p role="status" className="rounded-xl bg-gold-soft px-4 py-3 text-sm text-gold">
            The server is waking up. The first request can take up to a minute.
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <span className="flex items-start gap-2 break-all">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </span>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold"
            >
              Try again
            </button>
          </div>
        )}

        {!data && loading && (
          <p className="flex items-center justify-center gap-2 py-16 text-muted">
            <Loader2 className="h-5 w-5 motion-safe:animate-spin" />
            Loading your store data
          </p>
        )}

        {data && skus.length === 0 && (
          <Empty>
            No products yet for store "{storeId}". Upload a CSV in Data & exports or seed your graph.
          </Empty>
        )}

        {data && (
          <>
            {skus.length > 0 && (
              <section className="rounded-2xl bg-pine px-6 py-7 text-white sm:px-8">
                <p className="text-sm text-white/80">Best product to advertise to new customers</p>
                <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
                  {skus[0].name}
                </h2>
                <p className="mt-2 max-w-2xl text-sm text-white/85">
                  Triggers {skus[0].repeat_transitions_triggered} repeat purchases
                  {skus[0].first_order_repeat_rate > 0 &&
                    ` (${percent(skus[0].first_order_repeat_rate)} of first-time buyers come back)`}
                  {skus[0].avg_first_buyer_ltv > 0 &&
                    ` with ${money(skus[0].avg_first_buyer_ltv)} average buyer LTV`}
                  {skus[0].avg_days_to_repeat
                    ? ` — typically within ${Math.round(skus[0].avg_days_to_repeat)} days.`
                    : "."}
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setPickedSku(skus[0].sku);
                      setTab("products");
                      requestAnimationFrame(() =>
                        document.getElementById("next-offer")?.scrollIntoView({ block: "nearest" })
                      );
                    }}
                    className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-pine-dark hover:bg-mint"
                  >
                    See what to offer next
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("operations")}
                    className="rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
                  >
                    Export Klaviyo & Meta
                  </button>
                </div>
              </section>
            )}

            <nav aria-label="Sections" className="flex gap-4 overflow-x-auto border-b border-line sm:gap-6">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-current={tab === t.id ? "page" : undefined}
                  onClick={() => setTab(t.id)}
                  className={`-mb-px whitespace-nowrap border-b-2 py-3 text-sm font-semibold ${
                    tab === t.id
                      ? "border-pine text-ink"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>

            {tab === "products" && skus.length > 0 && (
              <Products
                skus={skus}
                selected={selected}
                onSelect={setPickedSku}
                sortBy={sortBy}
                onSortChange={setSortBy}
                isLive={isLive}
                apiUrl={apiUrl}
                storeId={storeId}
                reloadKey={reloadKey}
              />
            )}
            {tab === "bundles" && (
              <Bundles bundles={data.bundles || []} kits={data.kits || []} />
            )}
            {tab === "replenishment" && (
              <Replenishment items={data.replenishment || []} />
            )}
            {tab === "groups" && (
              <Groups
                personas={data.personas || []}
                segments={data.segments || { summary: {}, at_risk_customers: [] }}
                isLive={isLive}
                apiUrl={apiUrl}
                storeId={storeId}
              />
            )}
            {tab === "operations" && (
              <Operations
                isLive={isLive}
                apiUrl={apiUrl}
                apiKey={apiKey}
                storeId={storeId}
                skus={skus}
                attribution={data.attribution || DEMO_ATTRIBUTION}
                onDemoAttribution={setDemoAttribution}
                onStoreIngested={(newStoreId) => {
                  setStoreId(newStoreId);
                  setReloadKey((k) => k + 1);
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Empty({ children }) {
  return (
    <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
      {children}
    </p>
  );
}

function Products({
  skus,
  selected,
  onSelect,
  sortBy,
  onSortChange,
  isLive,
  apiUrl,
  storeId,
  reloadKey,
}) {
  const metricForBar = (p) => {
    if (sortBy === "first_order") return p.first_order_repeat_rate || 0;
    if (sortBy === "ltv") return p.downstream_margin || 0;
    if (sortBy === "margin") return p.margin || 0;
    return p.gateway_score || 0;
  };
  const top = Math.max(...skus.map(metricForBar)) || 1;
  const panel = useRef(null);

  const pick = (sku) => {
    onSelect(sku);
    if (window.matchMedia("(max-width: 1023px)").matches) {
      panel.current?.scrollIntoView({ block: "start" });
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">
            Ranked by repeat conversion, downstream margin, and timing. Select a product to inspect.
          </p>
          <label className="flex items-center gap-2 text-xs font-medium text-muted">
            Sort by
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value)}
              className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm font-semibold text-ink"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ol className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          {skus.map((p, i) => {
            const active = p.sku === selected.sku;
            return (
              <li key={p.sku}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => pick(p.sku)}
                  className={`flex w-full items-center gap-3 px-4 py-3.5 text-left focus-visible:-outline-offset-2 sm:gap-4 ${
                    active ? "bg-mint" : "hover:bg-page"
                  }`}
                >
                  <span className="w-5 shrink-0 text-sm font-semibold text-muted tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{p.name}</span>
                    <span className="block text-xs text-muted sm:text-sm">
                      {p.category}, {money(p.price)} · {percent(p.margin_pct)} margin
                      {p.first_order_repeat_rate > 0 &&
                        ` · ${percent(p.first_order_repeat_rate)} 1st-order repeat`}
                    </span>
                  </span>
                  <span className="w-24 shrink-0 sm:w-36" title={`Gateway score ${p.gateway_score}`}>
                    <span className="block h-2 rounded-full bg-line">
                      <span
                        className="block h-2 rounded-full bg-pine"
                        style={{ width: percent(metricForBar(p) / top) }}
                      />
                    </span>
                    <span className="mt-1 block text-right text-xs text-muted tabular-nums">
                      {sortBy === "ltv"
                        ? `${money(p.downstream_margin)} LTV`
                        : sortBy === "margin"
                          ? `${money(p.margin)} unit`
                          : `${p.repeat_transitions_triggered} repeats`}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <div ref={panel} id="next-offer" className="space-y-4 scroll-mt-4 lg:sticky lg:top-4">
        <NextOffer
          key={`${selected.sku}-${isLive}-${apiUrl}-${storeId}-${reloadKey}`}
          product={selected}
          isLive={isLive}
          apiUrl={apiUrl}
          storeId={storeId}
        />
        <CartUpsellSimulator
          skus={skus}
          selectedSku={selected.sku}
          isLive={isLive}
          apiUrl={apiUrl}
          storeId={storeId}
        />
      </div>
    </div>
  );
}

function NextOffer({ product, isLive, apiUrl, storeId }) {
  const [result, setResult] = useState(() =>
    isLive ? null : demoRecommendation(product.sku)
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isLive) return;
    const controller = new AbortController();
    fetch(
      `${apiUrl}/recommend/${encodeURIComponent(product.sku)}?store_id=${encodeURIComponent(storeId)}`,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!res.ok) throw new Error(res.status);
        return res.json();
      })
      .then(setResult)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [isLive, apiUrl, storeId, product.sku]);

  const nextOrders = (result?.top_next_order_skus || []).filter((n) => n.sku);
  const pairs = (result?.top_bundles || []).filter((b) => b.sku);

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6" aria-live="polite">
      <p className="text-sm text-muted">After someone buys</p>
      <h3 className="text-lg font-bold">{product.name}</h3>
      {result?.reorder_count > 0 && (
        <p className="mt-2 rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
          Replenished {result.reorder_count} times — typical refill window{" "}
          {Math.round(result.median_reorder_days || 30)} days.
        </p>
      )}

      {failed && (
        <p className="mt-4 text-sm text-red-800">
          Couldn't load suggestions. Reload the page to try again.
        </p>
      )}
      {!failed && !result && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
          Loading suggestions
        </p>
      )}

      {result && (
        <>
          <Suggestions
            title="Offer in the follow-up email"
            empty="No follow-up purchases recorded for this product yet."
            items={nextOrders.map((n) => ({
              sku: n.sku,
              name: n.name,
              note: n.median_days_between
                ? `Day ${Math.round(n.median_days_between)} · ${n.repeat_transitions}x`
                : `Bought next ${n.repeat_transitions}x`,
            }))}
          />
          <Suggestions
            title="Similar buyers also choose"
            empty="No close matches for this product yet."
            items={pairs.map((b) => ({
              sku: b.sku,
              name: b.name,
              note: `${percent(b.similarity)} match`,
            }))}
          />
        </>
      )}
    </section>
  );
}

function CartUpsellSimulator({ skus, selectedSku, isLive, apiUrl, storeId }) {
  const [cartSkus, setCartSkus] = useState([selectedSku]);
  const [liveRecs, setLiveRecs] = useState({ key: "", items: [] });

  const toggleSku = (sku) => {
    setCartSkus((prev) => {
      if (prev.includes(sku)) {
        return prev.length > 1 ? prev.filter((s) => s !== sku) : prev;
      }
      return [...prev.slice(-2), sku];
    });
  };

  const cartKey = `${apiUrl}|${storeId}|${cartSkus.join(",")}`;
  const busy = isLive && liveRecs.key !== cartKey;

  useEffect(() => {
    if (!isLive) return;
    const controller = new AbortController();
    fetch(`${apiUrl}/recommend/cart?store_id=${encodeURIComponent(storeId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skus: cartSkus, store_id: storeId, limit: 3 }),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : { recommendations: [] }))
      .then((d) => setLiveRecs({ key: cartKey, items: d.recommendations || [] }))
      .catch(() => {
        if (!controller.signal.aborted) setLiveRecs({ key: cartKey, items: [] });
      });
    return () => controller.abort();
  }, [cartKey, cartSkus, isLive, apiUrl, storeId]);

  const recs = isLive ? liveRecs.items : demoCartRecommendations(cartSkus);

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <ShoppingCart className="h-4 w-4 text-pine" />
        <h3 className="text-sm font-bold">Live cart upsell simulator</h3>
      </div>
      <p className="mt-1 text-xs text-muted">
        Select up to 3 items in a buyer's cart to see exclusions-aware upsells.
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {skus.slice(0, 6).map((p) => {
          const active = cartSkus.includes(p.sku);
          return (
            <button
              key={p.sku}
              type="button"
              onClick={() => toggleSku(p.sku)}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                active
                  ? "border-pine bg-pine text-white"
                  : "border-line bg-page text-ink hover:border-pine"
              }`}
            >
              {p.sku}
            </button>
          );
        })}
      </div>

      {busy ? (
        <p className="mt-3 text-xs text-muted">Calculating cart upsells...</p>
      ) : recs.length === 0 ? (
        <p className="mt-3 text-xs text-muted">No additional upsell candidates.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {recs.slice(0, 3).map((r) => (
            <li key={r.sku} className="flex items-baseline justify-between gap-2 py-2 text-sm">
              <span>
                {r.name}{" "}
                <span className="text-xs text-muted">({(r.signals || []).join(" + ")})</span>
              </span>
              <span className="shrink-0 font-semibold text-pine tabular-nums">
                {money(r.price)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Suggestions({ title, items, empty }) {
  return (
    <div className="mt-5">
      <h4 className="text-sm font-semibold">{title}</h4>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {items.map((item) => (
            <li key={item.sku} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
              <span>{item.name}</span>
              <span className="shrink-0 font-semibold text-pine tabular-nums">{item.note}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Bundles({ bundles, kits }) {
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const isHidden = (b) => b.insight_type === "hidden_cross_order_bundle";
  const shown = hiddenOnly ? bundles.filter(isHidden) : bundles;

  return (
    <div className="space-y-8">
      {kits.length > 0 && (
        <section>
          <h2 className="text-base font-bold">3-Step Routine Kits</h2>
          <p className="mt-1 mb-4 text-sm text-muted">
            Full multi-step routines built from your customer groups with 15% bundle pricing and net margin checks.
          </p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {kits.map((k) => (
              <li
                key={k.persona_id}
                className="flex flex-col rounded-2xl border border-line bg-white p-5"
              >
                <span className="self-start rounded-full bg-mint px-2.5 py-1 text-xs font-semibold text-pine-dark">
                  Save {k.discount_pct}% · {percent(k.kit_margin_pct)} margin
                </span>
                <h3 className="mt-3 font-semibold">{k.kit_name}</h3>
                <ul className="mt-2 mb-4 space-y-1 text-sm text-muted">
                  {k.products.map((prod) => (
                    <li key={prod.sku}>
                      {prod.name} ({money(prod.price)})
                    </li>
                  ))}
                </ul>
                <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3">
                  <div>
                    <dt className="text-xs text-muted">Full price</dt>
                    <dd className="text-sm font-semibold line-through text-muted tabular-nums">
                      {money(k.combined_price)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Kit price</dt>
                    <dd className="text-sm font-semibold text-pine tabular-nums">
                      {money(k.suggested_kit_price)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Net margin</dt>
                    <dd className="text-sm font-semibold tabular-nums">{money(k.kit_margin)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">2-SKU Bundle Pairs</h2>
            <p className="mt-1 max-w-xl text-sm text-muted">
              "Missed opportunity" pairs are bought by the same buyers across separate orders — sell them together at 12% off.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={hiddenOnly}
              onChange={(e) => setHiddenOnly(e.target.checked)}
              className="h-4 w-4 accent-pine"
            />
            Show missed opportunities only ({bundles.filter(isHidden).length})
          </label>
        </div>

        {shown.length === 0 ? (
          <Empty>No bundle ideas to show yet.</Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((b) => (
              <li
                key={`${b.sku_a}-${b.sku_b}`}
                className="flex flex-col rounded-2xl border border-line bg-white p-5"
              >
                <span
                  className={`self-start rounded-full px-2.5 py-1 text-xs font-semibold ${
                    isHidden(b) ? "bg-gold-soft text-gold" : "bg-mint text-pine-dark"
                  }`}
                >
                  {isHidden(b) ? "Missed opportunity" : "Often bought together"}
                </span>
                <h3 className="mt-3 mb-4 font-semibold">
                  {b.product_a} <span className="text-muted">+</span> {b.product_b}
                </h3>
                <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3">
                  <div>
                    <dt className="text-xs text-muted">Offer price</dt>
                    <dd className="text-sm font-semibold text-pine tabular-nums">
                      {money(b.suggested_bundle_price ?? b.combined_price)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Margin</dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      {b.bundle_margin != null ? money(b.bundle_margin) : percent(b.similarity_score)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Same cart</dt>
                    <dd className="text-sm font-semibold tabular-nums">{b.same_cart_orders}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Replenishment({ items }) {
  if (items.length === 0) {
    return <Empty>No same-SKU repeat reorders recorded yet.</Empty>;
  }

  return (
    <section>
      <p className="mb-4 text-sm text-muted">
        Products customers reorder on their own. Ideal candidates for Subscribe & Save or timed refill reminders.
      </p>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Reorders</th>
              <th className="px-4 py-3">Repeat buyers</th>
              <th className="px-4 py-3">Median cadence</th>
              <th className="px-4 py-3">Unit margin</th>
              <th className="px-4 py-3 text-right">Refill revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((item) => (
              <tr key={item.sku}>
                <td className="px-4 py-3">
                  <div className="font-semibold">{item.name}</div>
                  <div className="text-xs text-muted">
                    {item.sku} · {item.category}
                  </div>
                </td>
                <td className="px-4 py-3 font-semibold tabular-nums">{item.reorder_count}</td>
                <td className="px-4 py-3 tabular-nums">{item.reorder_customers}</td>
                <td className="px-4 py-3 tabular-nums">
                  Every {Math.round(item.median_reorder_days || item.avg_reorder_days || 30)} days
                </td>
                <td className="px-4 py-3 tabular-nums">{money(item.margin)}</td>
                <td className="px-4 py-3 text-right font-semibold text-pine tabular-nums">
                  {money(item.replenishment_revenue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Groups({ personas, segments, isLive, apiUrl, storeId }) {
  const summary = segments?.summary || {};
  const atRisk = segments?.at_risk_customers || [];

  const exportPersonaAudience = (personaId) => {
    if (isLive) {
      window.open(
        `${apiUrl}/exports/meta-audiences?store_id=${encodeURIComponent(storeId)}&persona_id=${personaId}&format=csv`,
        "_blank"
      );
      return;
    }
    const rows = atRisk
      .filter((c) => c.persona_cluster === personaId)
      .map((c) => ({ ...c, persona_cluster: personaId }));
    downloadCsvFile(
      `meta-audience-group-${personaId + 1}.csv`,
      ["customer_id", "persona_cluster", "segment", "order_count", "total_spend", "churn_risk"],
      rows
    );
  };

  return (
    <div className="space-y-8">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Total customers", summary.total_customers ?? 0, `${money(summary.avg_ltv)} avg LTV`],
          [
            "VIP repeat (3+ orders)",
            summary.vip_repeat_count ?? 0,
            `${summary.repeat_count ?? 0} two-order buyers`,
          ],
          ["1-and-done buyers", summary.one_and_done_count ?? 0, "Target with win-back flow"],
          [
            "High churn risk",
            summary.high_churn_count ?? 0,
            `${summary.medium_churn_count ?? 0} approaching window`,
          ],
        ].map(([label, val, sub]) => (
          <div key={label} className="rounded-2xl border border-line bg-white p-5">
            <p className="text-xs font-medium text-muted">{label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{val}</p>
            <p className="mt-1 text-xs text-muted">{sub}</p>
          </div>
        ))}
      </section>

      <section>
        <p className="mb-4 text-sm text-muted">
          Buyer-persona communities detected by Louvain. Export any group as a Meta lookalike or Klaviyo campaign seed.
        </p>
        {personas.length === 0 ? (
          <Empty>No customer groups found yet.</Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {personas.map((p, i) => (
              <li
                key={p.persona_id}
                className="flex flex-col rounded-2xl border border-line bg-white p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">Group {i + 1}</h3>
                    <p className="text-xs text-muted">
                      {p.customer_count ?? 0} buyers · {p.vip_count ?? 0} VIPs ·{" "}
                      {money(p.avg_customer_ltv || p.avg_sku_price)} avg LTV
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => exportPersonaAudience(p.persona_id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:border-pine"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {p.products.map((prod) => (
                    <li key={prod.sku} className="flex justify-between py-2.5 text-sm">
                      <span>{prod.name}</span>
                      <span className="text-xs text-muted tabular-nums">
                        {prod.price ? money(prod.price) : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      {atRisk.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Overdue & churn-risk buyers</h2>
          <p className="mb-4 text-sm text-muted">
            Customers past their expected reorder window based on their last purchase cadence.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Segment</th>
                  <th className="px-4 py-3">Orders</th>
                  <th className="px-4 py-3">Total spend</th>
                  <th className="px-4 py-3">Days silent</th>
                  <th className="px-4 py-3">Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {atRisk.map((c) => (
                  <tr key={c.customer_id}>
                    <td className="px-4 py-3 font-semibold">{c.customer_id}</td>
                    <td className="px-4 py-3 text-muted">{c.segment}</td>
                    <td className="px-4 py-3 tabular-nums">{c.order_count}</td>
                    <td className="px-4 py-3 tabular-nums">{money(c.total_spend)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {c.days_since_last_order}d (expected {Math.round(c.expected_reorder_days)}d)
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          c.churn_risk === "high"
                            ? "bg-gold-soft text-gold"
                            : "bg-mint text-pine-dark"
                        }`}
                      >
                        {c.churn_risk}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Operations({
  isLive,
  apiUrl,
  apiKey,
  storeId,
  skus,
  attribution,
  onDemoAttribution,
  onStoreIngested,
}) {
  const [uploadStoreId, setUploadStoreId] = useState(storeId);
  const [csvText, setCsvText] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const [eventSource, setEventSource] = useState("gateway_ad");
  const [eventType, setEventType] = useState("conversion");
  const [eventSku, setEventSku] = useState(skus[0]?.sku || "CLN-01");
  const [eventRevenue, setEventRevenue] = useState("56");

  const authHeaders = () => {
    const h = { "Content-Type": "application/json" };
    if (apiKey) h["X-API-Key"] = apiKey;
    return h;
  };

  const handleFilePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setStatusMsg(`Loaded ${file.name} (${text.split("\n").length - 1} lines). Ready to ingest.`);
  };

  const handleIngest = async (e) => {
    e.preventDefault();
    if (!csvText.trim()) {
      setStatusMsg("Select or paste an orders CSV first.");
      return;
    }
    if (!isLive) {
      setStatusMsg("Switch to Live data and connect your API to persist uploaded CSVs to Neo4j.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch(`${apiUrl}/ingest/csv`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ csv_text: csvText, store_id: uploadStoreId || "default" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setStatusMsg(
        `Ingested ${data.rows_ingested} line items into store "${data.store_id}" (${data.stats.products} SKUs, ${data.stats.customers} customers).`
      );
      onStoreIngested(data.store_id);
    } catch (err) {
      setStatusMsg(`Upload failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRunGds = async () => {
    if (!isLive) {
      setStatusMsg("Connect to Live data to trigger Aura GDS batch scoring.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch(
        `${apiUrl}/pipeline/run-gds?store_id=${encodeURIComponent(storeId)}`,
        { method: "POST", headers: authHeaders() }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setStatusMsg(
        `Aura GDS finished for "${storeId}": ${data.products_scored} products scored, ${data.persona_clusters} clusters.`
      );
      onStoreIngested(storeId);
    } catch (err) {
      setStatusMsg(`GDS run skipped/failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadKlaviyo = () => {
    if (isLive) {
      window.open(
        `${apiUrl}/exports/klaviyo?store_id=${encodeURIComponent(storeId)}&format=csv`,
        "_blank"
      );
      return;
    }
    const rows = skus.map((s) => {
      const rec = demoRecommendation(s.sku);
      const top = rec.top_next_order_skus[0] || {};
      return {
        trigger_sku: s.sku,
        trigger_product: s.name,
        persona_cluster: s.persona_cluster,
        recommended_next_sku: top.sku || "",
        recommended_next_product: top.name || "",
        send_after_days: top.median_days_between || s.avg_days_to_repeat || 30,
        historical_transitions: top.repeat_transitions || 0,
        replenishment_days: s.median_reorder_days || "",
      };
    });
    downloadCsvFile(
      "klaviyo-flows-sample.csv",
      [
        "trigger_sku",
        "trigger_product",
        "persona_cluster",
        "recommended_next_sku",
        "recommended_next_product",
        "send_after_days",
        "historical_transitions",
        "replenishment_days",
      ],
      rows
    );
  };

  const handleDownloadMeta = () => {
    if (isLive) {
      window.open(
        `${apiUrl}/exports/meta-audiences?store_id=${encodeURIComponent(storeId)}&format=csv`,
        "_blank"
      );
      return;
    }
    downloadCsvFile(
      "meta-audiences-sample.csv",
      ["customer_id", "persona_cluster", "segment", "order_count", "total_spend", "churn_risk"],
      DEMO_CUSTOMER_SEGMENTS.at_risk_customers
    );
  };

  const handleRecordEvent = async (e) => {
    e.preventDefault();
    const rev = eventType === "conversion" ? Number(eventRevenue) || 0 : 0;
    if (!isLive) {
      const next = structuredClone(attribution);
      let row = next.by_source.find((r) => r.source === eventSource);
      if (!row) {
        row = {
          source: eventSource,
          impressions: 0,
          clicks: 0,
          conversions: 0,
          revenue: 0,
          ctr: 0,
          conversion_rate: 0,
        };
        next.by_source.push(row);
      }
      if (eventType === "impression") {
        row.impressions += 1;
        next.totals.impressions += 1;
      } else if (eventType === "click") {
        row.clicks += 1;
        next.totals.clicks += 1;
      } else {
        row.conversions += 1;
        row.revenue = Number((row.revenue + rev).toFixed(2));
        next.totals.conversions += 1;
        next.totals.revenue = Number((next.totals.revenue + rev).toFixed(2));
      }
      onDemoAttribution(next);
      return;
    }

    try {
      const res = await fetch(`${apiUrl}/attribution/events`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          store_id: storeId,
          event_type: eventType,
          source: eventSource,
          sku: eventSku,
          revenue: rev,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.detail || `Status ${res.status}`);
      }
      onStoreIngested(storeId);
    } catch (err) {
      setStatusMsg(`Could not record event: ${err.message}`);
    }
  };

  const totals = attribution?.totals || {};

  return (
    <div className="space-y-8">
      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h2 className="text-base font-bold">One-click marketing exports</h2>
          <p className="mt-1 text-sm text-muted">
            Push graph insights straight into Klaviyo post-purchase flows or Meta lookalike audiences.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleDownloadKlaviyo}
              className="inline-flex items-center gap-2 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark"
            >
              <Download className="h-4 w-4" />
              Klaviyo flow triggers CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadMeta}
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-pine"
            >
              <Download className="h-4 w-4" />
              Meta audience seed CSV
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h2 className="text-base font-bold">Self-serve CSV ingestion & GDS</h2>
          <p className="mt-1 text-sm text-muted">
            Upload order lines (`order_id, customer_id, order_date, sku, product_name, category, price, qty`) into any store workspace.
          </p>
          <form onSubmit={handleIngest} className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-muted">
                Store ID
                <input
                  type="text"
                  value={uploadStoreId}
                  onChange={(e) => setUploadStoreId(e.target.value)}
                  className="ml-2 w-32 rounded-lg border border-line bg-page px-2.5 py-1 text-sm text-ink"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-pine">
                <Upload className="h-3.5 w-3.5" />
                Pick CSV file
                <input type="file" accept=".csv,text/csv" onChange={handleFilePick} className="hidden" />
              </label>
            </div>
            <textarea
              rows={3}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Or paste order CSV rows here..."
              className="w-full rounded-lg border border-line bg-page p-2.5 font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-60"
              >
                {busy ? "Processing..." : "Ingest & score store"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleRunGds}
                className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-pine disabled:opacity-60"
              >
                Run Aura GDS batch
              </button>
            </div>
            {statusMsg && <p className="text-xs font-medium text-pine-dark">{statusMsg}</p>}
          </form>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <TrendingUp className="h-4 w-4 text-pine" />
              Attribution & revenue lift
            </h2>
            <p className="mt-1 text-sm text-muted">
              Track impressions, clicks, and attributed revenue across your campaigns and upsells.
            </p>
          </div>
          <div className="flex gap-4 text-sm">
            <span>
              <strong className="tabular-nums">{totals.conversions ?? 0}</strong> conversions
            </span>
            <span className="font-semibold text-pine tabular-nums">
              {money(totals.revenue ?? 0)} attributed
            </span>
          </div>
        </div>

        <form onSubmit={handleRecordEvent} className="mt-4 flex flex-wrap items-end gap-2 border-y border-line py-3">
          <label className="text-xs font-medium text-muted">
            Channel
            <select
              value={eventSource}
              onChange={(e) => setEventSource(e.target.value)}
              className="mt-1 block rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm text-ink"
            >
              <option value="gateway_ad">Gateway ad</option>
              <option value="bundle_offer">Bundle offer</option>
              <option value="replenishment_flow">Replenishment flow</option>
              <option value="cart_upsell">Cart upsell</option>
            </select>
          </label>
          <label className="text-xs font-medium text-muted">
            Event
            <select
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="mt-1 block rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm text-ink"
            >
              <option value="impression">Impression</option>
              <option value="click">Click</option>
              <option value="conversion">Conversion</option>
            </select>
          </label>
          <label className="text-xs font-medium text-muted">
            SKU
            <input
              type="text"
              value={eventSku}
              onChange={(e) => setEventSku(e.target.value)}
              className="mt-1 block w-24 rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm text-ink"
            />
          </label>
          {eventType === "conversion" && (
            <label className="text-xs font-medium text-muted">
              Revenue
              <input
                type="number"
                step="0.01"
                value={eventRevenue}
                onChange={(e) => setEventRevenue(e.target.value)}
                className="mt-1 block w-24 rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm text-ink"
              />
            </label>
          )}
          <button
            type="submit"
            className="rounded-lg border border-line bg-white px-3.5 py-1.5 text-sm font-semibold hover:border-pine"
          >
            Log event
          </button>
        </form>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs font-semibold text-muted">
              <tr>
                <th className="py-2 pr-4">Source</th>
                <th className="py-2 pr-4">Impressions</th>
                <th className="py-2 pr-4">Clicks</th>
                <th className="py-2 pr-4">Conversions</th>
                <th className="py-2 pr-4">CTR</th>
                <th className="py-2 text-right">Attributed revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(attribution?.by_source || []).map((row) => (
                <tr key={row.source}>
                  <td className="py-2.5 pr-4 font-semibold">{row.source}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{row.impressions}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{row.clicks}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{row.conversions}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{percent(row.ctr)}</td>
                  <td className="py-2.5 text-right font-semibold text-pine tabular-nums">
                    {money(row.revenue)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
