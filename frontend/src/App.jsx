import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Database,
  Layers,
  Package,
  RefreshCw,
  Server,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";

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

export default function App() {
  const [isLive, setIsLive] = useState(Boolean(ENV_API_URL));
  const [apiUrl, setApiUrl] = useState(ENV_API_URL || "http://127.0.0.1:8000");
  const [gatewaySkus, setGatewaySkus] = useState(DEMO_GATEWAY_SKUS);
  const [bundles, setBundles] = useState(DEMO_BUNDLES);
  const [personas, setPersonas] = useState(DEMO_PERSONAS);
  const [selectedSku, setSelectedSku] = useState("CLN-01");
  const [recommendation, setRecommendation] = useState(null);

  const [loading, setLoading] = useState(false);
  const [wakingUp, setWakingUp] = useState(false);
  const [error, setError] = useState("");
  const [bundleFilter, setBundleFilter] = useState("all");

  const cleanBaseUrl = useMemo(
    () => apiUrl.trim().replace(/\/+$/, ""),
    [apiUrl]
  );

  const fetchDashboardData = async () => {
    if (!isLive) {
      setGatewaySkus(DEMO_GATEWAY_SKUS);
      setBundles(DEMO_BUNDLES);
      setPersonas(DEMO_PERSONAS);
      setError("");
      setLoading(false);
      setWakingUp(false);
      return;
    }

    if (!cleanBaseUrl) {
      setError("Enter a valid FastAPI base URL.");
      return;
    }

    setLoading(true);
    setError("");
    setWakingUp(false);

    const wakeTimer = setTimeout(() => setWakingUp(true), 3500);

    try {
      const [skusRes, bundlesRes, personasRes] = await Promise.all([
        fetch(`${cleanBaseUrl}/gateway-skus`),
        fetch(`${cleanBaseUrl}/bundles`),
        fetch(`${cleanBaseUrl}/personas`),
      ]);

      if (!skusRes.ok || !bundlesRes.ok || !personasRes.ok) {
        throw new Error(
          `API returned status ${skusRes.status}/${bundlesRes.status}/${personasRes.status}`
        );
      }

      const [skusData, bundlesData, personasData] = await Promise.all([
        skusRes.json(),
        bundlesRes.json(),
        personasRes.json(),
      ]);

      setGatewaySkus(skusData);
      setBundles(bundlesData);
      setPersonas(personasData);

      if (skusData.length > 0) {
        setSelectedSku((prev) =>
          skusData.some((item) => item.sku === prev) ? prev : skusData[0].sku
        );
      }
    } catch (err) {
      setError(
        `Could not connect to ${cleanBaseUrl}. If Render Free was asleep, wait 30 seconds and click Retry. (${err.message})`
      );
    } finally {
      clearTimeout(wakeTimer);
      setLoading(false);
      setWakingUp(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [isLive]);

  useEffect(() => {
    if (!selectedSku) return;

    if (!isLive) {
      const current =
        DEMO_GATEWAY_SKUS.find((p) => p.sku === selectedSku) ||
        DEMO_GATEWAY_SKUS[0];
      const matchingBundles = DEMO_BUNDLES.filter(
        (b) => b.sku_a === selectedSku || b.sku_b === selectedSku
      ).map((b) => ({
        sku: b.sku_a === selectedSku ? b.sku_b : b.sku_a,
        name: b.sku_a === selectedSku ? b.product_b : b.product_a,
        similarity: b.similarity_score,
      }));

      setRecommendation({
        sku: current.sku,
        name: current.name,
        gateway_score: current.gateway_score,
        top_bundles: matchingBundles,
        top_next_order_skus: matchingBundles.map((b, idx) => ({
          sku: b.sku,
          name: b.name,
          repeat_transitions: Math.max(12, 34 - idx * 9),
        })),
      });
      return;
    }

    let cancelled = false;
    fetch(`${cleanBaseUrl}/recommend/${encodeURIComponent(selectedSku)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setRecommendation(data);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedSku, isLive, cleanBaseUrl]);

  const filteredBundles = useMemo(() => {
    if (bundleFilter === "hidden") {
      return bundles.filter((b) => b.insight_type === "hidden_cross_order_bundle");
    }
    return bundles;
  }, [bundles, bundleFilter]);

  const hiddenBundleCount = useMemo(
    () =>
      bundles.filter((b) => b.insight_type === "hidden_cross_order_bundle")
        .length,
    [bundles]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">
                Gateway SKU &amp; Bundle Intelligence
              </h1>
              <p className="text-xs text-slate-400">
                Neo4j Graph Data Science - Multi-Order Customer Journey Audit
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800">
              <button
                type="button"
                onClick={() => setIsLive(false)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                  !isLive
                    ? "bg-slate-800 text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Demo Data
              </button>
              <button
                type="button"
                onClick={() => setIsLive(true)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition flex items-center gap-1.5 ${
                  isLive
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                Live FastAPI
              </button>
            </div>

            {isLive && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                  placeholder="https://your-service.onrender.com"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 w-64 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={fetchDashboardData}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white transition"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                  />
                  {loading ? "Syncing" : "Refresh"}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Connection / Wakeup Banners */}
        {wakingUp && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex items-center gap-3">
            <Activity className="w-5 h-5 text-amber-400 shrink-0 animate-pulse" />
            <span>
              Waking up the Render Free API instance. Cold starts typically take
              35 to 50 seconds on the first request.
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={fetchDashboardData}
              className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-medium text-rose-100 shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* KPI Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Top Gateway SKU</span>
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-white">
              {gatewaySkus[0]?.sku || "-"}
            </div>
            <p className="mt-1 text-xs text-slate-400 truncate">
              {gatewaySkus[0]?.name || "No data"}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Hidden Cross-Order Pairs</span>
              <Layers className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-white">
              {hiddenBundleCount}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Missed by single-cart plugins
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Buyer Persona Clusters</span>
              <Users className="w-4 h-4 text-sky-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-white">
              {personas.length}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Detected via Louvain modularity
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
              <span>Data Source</span>
              <Database className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-white flex items-center gap-2">
              <span>{isLive ? "AuraDB Live" : "Sample Dataset"}</span>
              {isLive && !error && !loading && (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400 truncate">
              {isLive ? cleanBaseUrl : "14 SKUs / 180 Customers"}
            </p>
          </div>
        </section>

        {/* Gateway SKUs + Post-Purchase Flow Simulator */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Gateway SKUs (Article Rank on Repeat Journeys)
                </h2>
                <p className="text-xs text-slate-400">
                  Products that convert first-time buyers into multi-order
                  customers. Click any row to inspect follow-up flows.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-6">SKU</th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Price</th>
                    <th className="py-3 px-4">Gateway Score</th>
                    <th className="py-3 px-6 text-right">Repeat Orders</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-sm">
                  {gatewaySkus.map((item) => {
                    const active = item.sku === selectedSku;
                    return (
                      <tr
                        key={item.sku}
                        onClick={() => setSelectedSku(item.sku)}
                        className={`cursor-pointer transition ${
                          active
                            ? "bg-indigo-500/15"
                            : "hover:bg-slate-800/50"
                        }`}
                      >
                        <td className="py-3.5 px-6 font-mono text-xs font-semibold text-indigo-300">
                          {item.sku}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-white">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-400">
                            {item.category} - Cluster #{item.persona_cluster}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-300">
                          ${Number(item.price).toFixed(2)}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            {item.gateway_score}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right font-medium text-slate-200">
                          {item.repeat_transitions_triggered}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Post-Purchase Email Flow Card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider">
                <Package className="w-4 h-4" />
                <span>Klaviyo Post-Purchase Flow</span>
              </div>
              <h3 className="mt-2 text-lg font-semibold text-white">
                {recommendation?.name || selectedSku}
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Recommended next-order pitches when a customer buys{" "}
                <span className="font-mono text-slate-200">{selectedSku}</span>
              </p>

              <div className="mt-6 space-y-4">
                <div>
                  <div className="text-xs font-medium text-slate-400 mb-2">
                    Top Sequential Reorder Targets
                  </div>
                  <div className="space-y-2">
                    {(recommendation?.top_next_order_skus || [])
                      .filter((n) => n.sku)
                      .map((nxt) => (
                        <div
                          key={nxt.sku}
                          className="rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 flex items-center justify-between"
                        >
                          <div>
                            <div className="text-sm font-medium text-white">
                              {nxt.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              {nxt.sku}
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-indigo-300">
                            {nxt.repeat_transitions} transitions
                          </span>
                        </div>
                      ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-400 mb-2">
                    Highest Node-Similarity Pairings
                  </div>
                  <div className="space-y-2">
                    {(recommendation?.top_bundles || [])
                      .filter((b) => b.sku)
                      .map((bnd) => (
                        <div
                          key={bnd.sku}
                          className="rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 flex items-center justify-between"
                        >
                          <div className="text-sm text-slate-200">
                            {bnd.name}
                          </div>
                          <span className="text-xs font-mono text-emerald-300">
                            {(bnd.similarity * 100).toFixed(0)}% match
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-800 text-xs text-slate-400">
              Action: Feature{" "}
              <span className="text-slate-200 font-medium">{selectedSku}</span>{" "}
              in top-of-funnel Meta ads to maximize 60-day LTV.
            </div>
          </div>
        </section>

        {/* Cross-Order Bundle Opportunities */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <div>
              <h2 className="text-base font-semibold text-white">
                High-Affinity Product Bundles (Node Similarity)
              </h2>
              <p className="text-xs text-slate-400">
                Pairs bought by the same customer cohorts across separate
                orders.
              </p>
            </div>

            <div className="inline-flex rounded-lg bg-slate-950 p-1 border border-slate-800 self-start">
              <button
                type="button"
                onClick={() => setBundleFilter("all")}
                className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                  bundleFilter === "all"
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                All Pairs ({bundles.length})
              </button>
              <button
                type="button"
                onClick={() => setBundleFilter("hidden")}
                className={`px-3 py-1 rounded-md text-xs font-medium transition ${
                  bundleFilter === "hidden"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Hidden Cross-Order ({hiddenBundleCount})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredBundles.map((b) => {
              const isHidden = b.insight_type === "hidden_cross_order_bundle";
              return (
                <div
                  key={`${b.sku_a}-${b.sku_b}`}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          isHidden
                            ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {isHidden
                          ? "Hidden Cross-Order Bundle"
                          : "Same-Cart Co-Purchase"}
                      </span>
                      <span className="text-xs font-mono text-emerald-400 font-semibold">
                        {(b.similarity_score * 100).toFixed(1)}% affinity
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-sm font-medium text-white">
                      <span>{b.product_a}</span>
                      <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>{b.product_b}</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                    <span>
                      Bundle Value:{" "}
                      <strong className="text-slate-200">
                        ${Number(b.combined_price).toFixed(2)}
                      </strong>
                    </span>
                    <span>Same-cart orders: {b.same_cart_orders}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Buyer Personas */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {personas.map((p) => (
            <div
              key={p.persona_id}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-sky-400">
                  Persona Cluster #{p.persona_id}
                </span>
                <span className="text-xs text-slate-400">
                  Avg SKU ${Number(p.avg_sku_price).toFixed(2)}
                </span>
              </div>
              <div className="space-y-2">
                {p.products.map((prod) => (
                  <div
                    key={prod.sku}
                    className="flex items-center justify-between text-xs bg-slate-950/70 rounded-lg px-3 py-2 border border-slate-800/70"
                  >
                    <span className="text-slate-200 font-medium">
                      {prod.name}
                    </span>
                    <span className="font-mono text-slate-400">{prod.sku}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}