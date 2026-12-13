import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";

const ENV_API_URL = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const DEMO_GATEWAY_SKUS = [
  {
    sku: "CLN-01",
    name: "Vitamin C Gel Cleanser",
    category: "Skincare",
    price: 18.0,
    gateway_score: 0.4128,
    persona_cluster: 0,
    repeat_transitions_triggered: 94,
  },
  {
    sku: "SHP-01",
    name: "Rosemary Scalp Shampoo",
    category: "Haircare",
    price: 22.0,
    gateway_score: 0.3895,
    persona_cluster: 1,
    repeat_transitions_triggered: 87,
  },
  {
    sku: "LIP-01",
    name: "SPF Lip Balm Duo",
    category: "Essentials",
    price: 14.0,
    gateway_score: 0.3412,
    persona_cluster: 2,
    repeat_transitions_triggered: 72,
  },
  {
    sku: "SRM-02",
    name: "Niacinamide 10% Serum",
    category: "Skincare",
    price: 34.0,
    gateway_score: 0.214,
    persona_cluster: 0,
    repeat_transitions_triggered: 41,
  },
  {
    sku: "CND-02",
    name: "Argan Repair Conditioner",
    category: "Haircare",
    price: 24.0,
    gateway_score: 0.1984,
    persona_cluster: 1,
    repeat_transitions_triggered: 38,
  },
  {
    sku: "HND-02",
    name: "Shea Hand Cream",
    category: "Essentials",
    price: 16.0,
    gateway_score: 0.1755,
    persona_cluster: 2,
    repeat_transitions_triggered: 29,
  },
];

const DEMO_BUNDLES = [
  {
    sku_a: "CLN-01",
    product_a: "Vitamin C Gel Cleanser",
    sku_b: "MOI-03",
    product_b: "Ceramide Barrier Cream",
    combined_price: 56.0,
    similarity_score: 0.684,
    same_cart_orders: 1,
    insight_type: "hidden_cross_order_bundle",
  },
  {
    sku_a: "SHP-01",
    product_a: "Rosemary Scalp Shampoo",
    sku_b: "OIL-03",
    product_b: "Botanical Hair Growth Oil",
    combined_price: 58.0,
    similarity_score: 0.651,
    same_cart_orders: 2,
    insight_type: "hidden_cross_order_bundle",
  },
  {
    sku_a: "LIP-01",
    product_a: "SPF Lip Balm Duo",
    sku_b: "KIT-04",
    product_b: "Weekend Mini Travel Kit",
    combined_price: 59.0,
    similarity_score: 0.612,
    same_cart_orders: 0,
    insight_type: "hidden_cross_order_bundle",
  },
  {
    sku_a: "CLN-01",
    product_a: "Vitamin C Gel Cleanser",
    sku_b: "SRM-02",
    product_b: "Niacinamide 10% Serum",
    combined_price: 52.0,
    similarity_score: 0.594,
    same_cart_orders: 14,
    insight_type: "frequent_same_cart_bundle",
  },
  {
    sku_a: "SHP-01",
    product_a: "Rosemary Scalp Shampoo",
    sku_b: "CND-02",
    product_b: "Argan Repair Conditioner",
    combined_price: 46.0,
    similarity_score: 0.579,
    same_cart_orders: 19,
    insight_type: "frequent_same_cart_bundle",
  },
];

const DEMO_PERSONAS = [
  {
    persona_id: 0,
    sku_count: 5,
    avg_sku_price: 29.6,
    products: [
      { sku: "CLN-01", name: "Vitamin C Gel Cleanser", gateway_score: 0.4128 },
      { sku: "SRM-02", name: "Niacinamide 10% Serum", gateway_score: 0.214 },
      { sku: "MOI-03", name: "Ceramide Barrier Cream", gateway_score: 0.162 },
    ],
  },
  {
    persona_id: 1,
    sku_count: 5,
    avg_sku_price: 30.0,
    products: [
      { sku: "SHP-01", name: "Rosemary Scalp Shampoo", gateway_score: 0.3895 },
      { sku: "CND-02", name: "Argan Repair Conditioner", gateway_score: 0.1984 },
      { sku: "OIL-03", name: "Botanical Hair Growth Oil", gateway_score: 0.154 },
    ],
  },
  {
    persona_id: 2,
    sku_count: 4,
    avg_sku_price: 24.75,
    products: [
      { sku: "LIP-01", name: "SPF Lip Balm Duo", gateway_score: 0.3412 },
      { sku: "HND-02", name: "Shea Hand Cream", gateway_score: 0.1755 },
      { sku: "KIT-04", name: "Weekend Mini Travel Kit", gateway_score: 0.131 },
    ],
  },
];

const TABS = [
  { id: "products", label: "Starter products" },
  { id: "bundles", label: "Bundle ideas" },
  { id: "groups", label: "Customer groups" },
];

const DEMO = {
  skus: DEMO_GATEWAY_SKUS,
  bundles: DEMO_BUNDLES,
  personas: DEMO_PERSONAS,
};

const money = (value) => `$${Number(value).toFixed(2)}`;
const percent = (value) => `${Math.round(value * 100)}%`;
const cleanUrl = (url) => url.trim().replace(/\/+$/, "");

function demoRecommendation(sku) {
  const matches = DEMO_BUNDLES.filter(
    (b) => b.sku_a === sku || b.sku_b === sku
  ).map((b) => ({
    sku: b.sku_a === sku ? b.sku_b : b.sku_a,
    name: b.sku_a === sku ? b.product_b : b.product_a,
    similarity: b.similarity_score,
  }));

  return {
    top_bundles: matches,
    top_next_order_skus: matches.map((m, i) => ({
      sku: m.sku,
      name: m.name,
      repeat_transitions: Math.max(12, 34 - i * 9),
    })),
  };
}

export default function App() {
  const [isLive, setIsLive] = useState(Boolean(ENV_API_URL));
  const [urlInput, setUrlInput] = useState(ENV_API_URL || "http://127.0.0.1:8000");
  const [apiUrl, setApiUrl] = useState(cleanUrl(urlInput));
  const [reloadKey, setReloadKey] = useState(0);

  const [liveData, setLiveData] = useState(null);
  // Results are tagged with the request they belong to, so stale ones are ignored.
  const [result, setResult] = useState({ key: null, error: "" });
  const [slowKey, setSlowKey] = useState(null);

  const requestKey = `${apiUrl}|${reloadKey}`;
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

  // Live mode never falls back to sample numbers.
  const data = isLive ? liveData : DEMO;
  const skus = data?.skus ?? [];
  const selected = skus.find((p) => p.sku === pickedSku) || skus[0];

  useEffect(() => {
    if (!isLive || !apiUrl) return;

    const key = `${apiUrl}|${reloadKey}`;
    const controller = new AbortController();
    const wakeTimer = setTimeout(() => setSlowKey(key), 3500);

    const get = async (path) => {
      const res = await fetch(`${apiUrl}${path}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`${path} returned status ${res.status}`);
      return res.json();
    };

    Promise.all([get("/gateway-skus"), get("/bundles"), get("/personas")])
      .then(([skusData, bundles, personas]) => {
        setLiveData({ skus: skusData, bundles, personas });
        setResult({ key, error: "" });
      })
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
  }, [isLive, apiUrl, reloadKey]);

  const connect = (event) => {
    event.preventDefault();
    const next = cleanUrl(urlInput);
    if (next !== apiUrl) setLiveData(null);
    setApiUrl(next);
    setReloadKey((k) => k + 1);
  };

  return (
    <div className="min-h-screen font-sans antialiased">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-bold">Store insights</h1>
            <p className="text-sm text-muted">What to sell first, next and together</p>
          </div>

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
          <Empty>No products yet. Add order data to your graph, then reload the page.</Empty>
        )}

        {data && skus.length > 0 && (
          <>
            <section className="rounded-2xl bg-pine px-6 py-7 text-white sm:px-8">
              <p className="text-sm text-white/80">Best product to advertise to new customers</p>
              <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
                {skus[0].name}
              </h2>
              <p className="mt-2 max-w-xl text-sm text-white/85">
                It ranks first at bringing buyers back for another order, with{" "}
                {skus[0].repeat_transitions_triggered} repeat purchases following it.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPickedSku(skus[0].sku);
                  setTab("products");
                  requestAnimationFrame(() =>
                    document.getElementById("next-offer")?.scrollIntoView({ block: "nearest" })
                  );
                }}
                className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-pine-dark hover:bg-mint"
              >
                See what to offer next
              </button>
            </section>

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

            {tab === "products" && (
              <Products
                skus={skus}
                selected={selected}
                onSelect={setPickedSku}
                isLive={isLive}
                apiUrl={apiUrl}
                reloadKey={reloadKey}
              />
            )}
            {tab === "bundles" && <Bundles bundles={data.bundles} />}
            {tab === "groups" && <Groups personas={data.personas} />}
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

function Products({ skus, selected, onSelect, isLive, apiUrl, reloadKey }) {
  const top = Math.max(...skus.map((p) => p.gateway_score)) || 1;
  const panel = useRef(null);

  const pick = (sku) => {
    onSelect(sku);
    // On narrow screens the detail panel sits below the list.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      panel.current?.scrollIntoView({ block: "start" });
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <section>
        <p className="mb-3 text-sm text-muted">
          Ranked by how well each product turns a first order into repeat orders. Select one to
          see what to offer next.
        </p>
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
                    <span className="block text-sm text-muted">
                      {p.category}, {money(p.price)}
                    </span>
                  </span>
                  <span className="w-24 shrink-0 sm:w-36" title={`Gateway score ${p.gateway_score}`}>
                    <span className="block h-2 rounded-full bg-line">
                      <span
                        className="block h-2 rounded-full bg-pine"
                        style={{ width: percent(p.gateway_score / top) }}
                      />
                    </span>
                    <span className="mt-1 block text-right text-xs text-muted tabular-nums">
                      {p.repeat_transitions_triggered} repeats
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <div ref={panel} id="next-offer" className="scroll-mt-4 lg:sticky lg:top-4">
        <NextOffer
          key={`${selected.sku}-${isLive}-${apiUrl}-${reloadKey}`}
          product={selected}
          isLive={isLive}
          apiUrl={apiUrl}
        />
      </div>
    </div>
  );
}

// Remounts when the product or source changes, so old results never linger.
function NextOffer({ product, isLive, apiUrl }) {
  const [result, setResult] = useState(() =>
    isLive ? null : demoRecommendation(product.sku)
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isLive) return;
    const controller = new AbortController();
    fetch(`${apiUrl}/recommend/${encodeURIComponent(product.sku)}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(res.status);
        return res.json();
      })
      .then(setResult)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [isLive, apiUrl, product.sku]);

  const nextOrders = (result?.top_next_order_skus || []).filter((n) => n.sku);
  const pairs = (result?.top_bundles || []).filter((b) => b.sku);

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6" aria-live="polite">
      <p className="text-sm text-muted">After someone buys</p>
      <h3 className="text-lg font-bold">{product.name}</h3>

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
              note: `Bought next ${n.repeat_transitions} ${n.repeat_transitions === 1 ? "time" : "times"}`,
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

function Bundles({ bundles }) {
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const isHidden = (b) => b.insight_type === "hidden_cross_order_bundle";
  const shown = hiddenOnly ? bundles.filter(isHidden) : bundles;

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted">
          Products the same kinds of customers buy. "Missed opportunity" pairs are rarely in the same
          order, so try selling them as a set.
        </p>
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
                {[
                  ["Set price", money(b.combined_price)],
                  ["Match", percent(b.similarity_score)],
                  ["Same cart", b.same_cart_orders],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className="text-sm font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Groups({ personas }) {
  if (personas.length === 0) return <Empty>No customer groups found yet.</Empty>;

  return (
    <section>
      <p className="mb-4 text-sm text-muted">
        Products that tend to be bought by the same people. Use each group for its own campaign.
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {personas.map((p, i) => (
          <li key={p.persona_id} className="rounded-2xl border border-line bg-white p-5">
            <h3 className="font-semibold">Group {i + 1}</h3>
            <p className="text-sm text-muted">Average product price {money(p.avg_sku_price)}</p>
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {p.products.map((prod) => (
                <li key={prod.sku} className="py-2.5 text-sm">
                  {prod.name}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
