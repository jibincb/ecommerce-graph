import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  LogOut,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Upload,
  User,
} from "lucide-react";
import {
  autoMapColumns,
  CANONICAL_FIELDS,
  getMissingRequiredFields,
  parseCsvPreview,
  PRESET_OPTIONS,
} from "./csvMapper";

const ENV_API_URL = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const TABS = [
  { id: "products", label: "Starter products" },
  { id: "bundles", label: "Bundle ideas" },
  { id: "replenishment", label: "Replenishment" },
  { id: "groups", label: "Customers & ROI" },
  { id: "operations", label: "Import & exports" },
];

const SORT_OPTIONS = [
  { id: "gateway_score", label: "Cold-ad entry score" },
  { id: "first_order", label: "1st-order repeat %" },
  { id: "ltv", label: "Downstream margin" },
  { id: "margin", label: "Unit margin" },
  { id: "bridge", label: "Cross-category reach" },
];

const CSV_TEMPLATE = [
  "order_id,customer_id,order_date,sku,product_name,category,price,unit_cost,qty",
  "ORD-1001,CUST-001,2026-01-10,CLN-01,Vitamin C Gel Cleanser,Skincare,18.00,5.40,1",
  "ORD-1002,CUST-001,2026-02-04,SRM-02,Niacinamide 10% Serum,Skincare,34.00,9.80,1",
  "ORD-1003,CUST-002,2026-01-15,SHP-01,Rosemary Scalp Shampoo,Haircare,22.00,6.60,1",
].join("\n");

const money = (value) => `$${Number(value || 0).toFixed(2)}`;
const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;
const cleanUrl = (url) => url.trim().replace(/\/+$/, "");

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function loadSavedMapping(storeId) {
  try {
    const raw = localStorage.getItem(`csv_mapping:${storeId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStoreMapping(storeId, mapping) {
  try {
    localStorage.setItem(`csv_mapping:${storeId}`, JSON.stringify(mapping));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function loadAuthToken() {
  try {
    return localStorage.getItem("auth_token") || "";
  } catch {
    return "";
  }
}

function saveAuthToken(token) {
  try {
    if (token) localStorage.setItem("auth_token", token);
    else localStorage.removeItem("auth_token");
  } catch {
    // Ignore storage errors
  }
}

async function openWithAuth(url, token) {
  if (!token) {
    window.open(url, "_blank");
    return;
  }
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  window.open(objUrl, "_blank");
  setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
}

function downloadTemplateCsv() {
  const blob = new Blob([CSV_TEMPLATE], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "orders-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [urlInput, setUrlInput] = useState(ENV_API_URL || "http://127.0.0.1:8000");
  const [apiUrl, setApiUrl] = useState(cleanUrl(urlInput));
  const [apiKey, setApiKey] = useState("");
  const [authToken, setAuthToken] = useState(loadAuthToken);
  const [authUser, setAuthUser] = useState(null);
  const [authNotice, setAuthNotice] = useState("");
  const [storeId, setStoreId] = useState("default");
  const [windowDays, setWindowDays] = useState(60);
  const [sortBy, setSortBy] = useState("gateway_score");
  const [reloadKey, setReloadKey] = useState(0);

  const [liveData, setLiveData] = useState(null);
  const [result, setResult] = useState({ key: null, error: "" });
  const [slowKey, setSlowKey] = useState(null);

  const requestKey = `${apiUrl}|${storeId}|${sortBy}|${windowDays}|${authToken}|${reloadKey}`;
  const settled = result.key === requestKey;
  const loading = Boolean(authToken && apiUrl) && !settled;
  const wakingUp = loading && slowKey === requestKey;
  const error = !apiUrl
    ? "Enter your API address, then select Connect."
    : settled
      ? result.error
      : "";

  const [tab, setTab] = useState("products");
  const [pickedSku, setPickedSku] = useState(null);

  const skus = liveData?.skus ?? [];
  const selected = skus.find((p) => p.sku === pickedSku) || skus[0];

  useEffect(() => {
    if (!authToken || !apiUrl) return;

    const key = `${apiUrl}|${storeId}|${sortBy}|${windowDays}|${authToken}|${reloadKey}`;
    const controller = new AbortController();
    const wakeTimer = setTimeout(() => setSlowKey(key), 3500);
    const reqHeaders = { Authorization: `Bearer ${authToken}` };

    const getWithStore = async (path, targetStore) => {
      const sep = path.includes("?") ? "&" : "?";
      const qs = `store_id=${encodeURIComponent(targetStore)}`;
      const res = await fetch(`${apiUrl}${path}${sep}${qs}`, {
        signal: controller.signal,
        headers: reqHeaders,
      });
      if (res.status === 401) {
        throw new Error("AUTH_EXPIRED");
      }
      if (!res.ok) throw new Error(`${path} returned status ${res.status}`);
      return res.json();
    };

    const loadAll = async () => {
      const meRes = await fetch(`${apiUrl}/auth/me`, {
        signal: controller.signal,
        headers: reqHeaders,
      });
      if (meRes.status === 401) throw new Error("AUTH_EXPIRED");
      const meData = meRes.ok ? await meRes.json() : { authenticated: false };
      if (!meData?.authenticated) throw new Error("AUTH_EXPIRED");

      const allowedStores = meData.stores || [];
      const activeStore =
        allowedStores.length > 0 && !allowedStores.includes(storeId)
          ? allowedStores[0]
          : storeId;
      if (activeStore !== storeId) {
        setStoreId(activeStore);
      }

      const [
        skusData,
        bundles,
        kits,
        personas,
        replenishment,
        segments,
        attribution,
        channels,
        futureVips,
        opportunity,
        cohortCompare,
        upgrades,
        discountImpact,
        alerts,
        stores,
      ] = await Promise.all([
        getWithStore(`/gateway-skus?sort_by=${encodeURIComponent(sortBy)}`, activeStore),
        getWithStore("/bundles", activeStore),
        getWithStore("/bundles/kits", activeStore),
        getWithStore("/personas", activeStore),
        getWithStore("/replenishment", activeStore),
        getWithStore("/customers/segments", activeStore),
        getWithStore("/attribution/summary", activeStore),
        getWithStore("/channels", activeStore),
        getWithStore("/customers/future-vips", activeStore),
        getWithStore("/insights/opportunity", activeStore),
        getWithStore(`/insights/cohort-compare?window_days=${windowDays}`, activeStore),
        getWithStore("/insights/upgrades", activeStore),
        getWithStore("/insights/discount-impact", activeStore),
        getWithStore("/insights/alerts", activeStore),
        fetch(`${apiUrl}/stores`, { signal: controller.signal, headers: reqHeaders }).then((r) =>
          r.ok ? r.json() : allowedStores.map((s) => ({ store_id: s }))
        ),
      ]);

      setAuthUser(meData.user);
      setLiveData({
        skus: skusData,
        bundles,
        kits,
        personas,
        replenishment,
        segments,
        attribution,
        channels,
        futureVips,
        opportunity,
        cohortCompare,
        upgrades,
        discountImpact,
        alerts,
        stores,
      });
      setResult({ key, error: "" });
    };

    loadAll()
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err.message === "AUTH_EXPIRED") {
          saveAuthToken("");
          setAuthToken("");
          setAuthUser(null);
          setLiveData(null);
          setAuthNotice("Your session expired. Please sign in again.");
          return;
        }
        setResult({
          key,
          error: `Couldn't load data from ${apiUrl}. Make sure the FastAPI server is running. (${err.message})`,
        });
      })
      .finally(() => clearTimeout(wakeTimer));

    return () => {
      clearTimeout(wakeTimer);
      controller.abort();
    };
  }, [apiUrl, storeId, sortBy, windowDays, authToken, reloadKey]);

  const connect = (event) => {
    event.preventDefault();
    const next = cleanUrl(urlInput);
    if (next !== apiUrl) setLiveData(null);
    setApiUrl(next);
    setReloadKey((k) => k + 1);
  };

  const storeOptions = useMemo(() => {
    const ids = new Set();
    for (const s of liveData?.stores || []) {
      if (s.store_id) ids.add(s.store_id);
    }
    if (storeId) ids.add(storeId);
    return Array.from(ids);
  }, [liveData?.stores, storeId]);

  const handleStoreIngested = (newStoreId) => {
    setStoreId(newStoreId);
    setPickedSku(null);
    setTab("products");
    setReloadKey((k) => k + 1);
  };

  if (!authToken) {
    return (
      <AuthScreen
        apiUrl={apiUrl}
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        onApiUrlSave={(next) => setApiUrl(cleanUrl(next))}
        initialNotice={authNotice}
        onLoggedIn={(token, user, stores) => {
          setAuthNotice("");
          saveAuthToken(token);
          setAuthToken(token);
          setAuthUser(user);
          setLiveData(null);
          if (stores?.length) setStoreId(stores[0]);
          setReloadKey((k) => k + 1);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen font-sans antialiased">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-bold">Store insights</h1>
            <p className="text-sm text-muted">What to sell first, next and together</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted">Store</span>
              <select
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                  setPickedSku(null);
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

            <button
              type="button"
              onClick={() => setTab("operations")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-pine px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-pine-dark"
            >
              <Upload className="h-4 w-4" />
              Import CSV
            </button>

            <button
              type="button"
              onClick={() => {
                saveAuthToken("");
                setAuthToken("");
                setAuthUser(null);
                setLiveData(null);
                setAuthNotice("");
              }}
              title={authUser ? `Signed in as ${authUser.email}` : "Sign out"}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-page px-3 py-1.5 text-xs font-semibold hover:border-pine"
            >
              <LogOut className="h-3.5 w-3.5" />
              {authUser ? `${authUser.name || authUser.email} · Sign out` : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {!ENV_API_URL && (
          <form onSubmit={connect} className="flex flex-wrap items-center gap-2">
            <label htmlFor="api-url" className="text-sm font-medium">
              API address
            </label>
            <input
              id="api-url"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:8000"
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

        {!liveData && loading && (
          <p className="flex items-center justify-center gap-2 py-16 text-muted">
            <Loader2 className="h-5 w-5 motion-safe:animate-spin" />
            Loading your store insights
          </p>
        )}

        {liveData && skus.length === 0 && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-dashed border-line bg-white p-6">
              <h2 className="text-base font-bold">No order data in "{storeId}" yet</h2>
              <p className="mt-1 text-sm text-muted">
                Import a customer orders CSV below to analyze your store orders and compute starter products, bundles, and customer groups.
              </p>
            </div>
            <CsvImportCard
              apiUrl={apiUrl}
              apiKey={apiKey}
              authToken={authToken}
              storeId={storeId}
              onStoreIngested={handleStoreIngested}
            />
          </section>
        )}

        {liveData && skus.length > 0 && (
          <>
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
                  onClick={() =>
                    openWithAuth(
                      `${apiUrl}/exports/audit-report?store_id=${encodeURIComponent(storeId)}&format=html`,
                      authToken
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
                >
                  <FileText className="h-4 w-4" />
                  Audit report
                </button>
                <button
                  type="button"
                  onClick={() => setTab("operations")}
                  className="rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
                >
                  Import CSV or export flows
                </button>
              </div>
            </section>

            {liveData.opportunity && (
              <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-xs font-medium text-muted">Est. revenue upside</p>
                  <p className="mt-1 text-xl font-bold text-pine tabular-nums">
                    +{money(liveData.opportunity.total_opportunity)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {liveData.opportunity.missed_bundles} missed bundles + win-backs
                  </p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-xs font-medium text-muted">Cross-category connectors</p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {liveData.opportunity.bridge_skus}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">Connect distinct buyer groups</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-xs font-medium text-muted">Refill subscription upside</p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    +{money(liveData.opportunity.refill_upside)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">From auto-replenish offers</p>
                </div>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <p className="text-xs font-medium text-muted">Catalog health alerts</p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {liveData.opportunity.toxic_skus + liveData.opportunity.out_of_stock_skus + (liveData.opportunity.low_runway_skus || 0)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {liveData.opportunity.toxic_skus} high-return · {liveData.opportunity.out_of_stock_skus} out of stock
                    {(liveData.opportunity.low_runway_skus || 0) > 0 && ` · ${liveData.opportunity.low_runway_skus} low stock`}
                  </p>
                </div>
              </section>
            )}

            {(liveData.alerts || []).length > 0 && (
              <section className="rounded-2xl border border-line bg-white p-4 sm:p-5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                    <AlertCircle className="h-4 w-4 text-gold" />
                    Action alerts ({liveData.alerts.length})
                  </h2>
                  <span className="text-xs text-muted">Click an alert to jump to the fix</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {liveData.alerts.slice(0, 4).map((al) => (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => setTab(al.tab || "products")}
                      className={`rounded-xl border px-3.5 py-2.5 text-left transition hover:border-pine ${
                        al.severity === "high"
                          ? "border-gold/40 bg-gold-soft/40"
                          : "border-line bg-page"
                      }`}
                    >
                      <span className="block text-xs font-semibold text-ink">{al.title}</span>
                      <span className="mt-0.5 block text-[11px] text-muted">{al.detail}</span>
                    </button>
                  ))}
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

            {tab === "products" && (
              <Products
                skus={skus}
                selected={selected}
                onSelect={setPickedSku}
                sortBy={sortBy}
                onSortChange={setSortBy}
                apiUrl={apiUrl}
                authToken={authToken}
                storeId={storeId}
                reloadKey={reloadKey}
              />
            )}
            {tab === "bundles" && (
              <Bundles
                bundles={liveData.bundles || []}
                kits={liveData.kits || []}
                upgrades={liveData.upgrades || []}
              />
            )}
            {tab === "replenishment" && (
              <Replenishment items={liveData.replenishment || []} />
            )}
            {tab === "groups" && (
              <Groups
                personas={liveData.personas || []}
                segments={liveData.segments || { summary: {}, at_risk_customers: [] }}
                channels={liveData.channels || []}
                discountImpact={liveData.discountImpact || []}
                futureVips={liveData.futureVips || []}
                cohortCompare={liveData.cohortCompare}
                windowDays={windowDays}
                onWindowChange={setWindowDays}
                apiUrl={apiUrl}
                authToken={authToken}
                storeId={storeId}
              />
            )}
            {tab === "operations" && (
              <Operations
                apiUrl={apiUrl}
                apiKey={apiKey}
                authToken={authToken}
                storeId={storeId}
                skus={skus}
                attribution={liveData.attribution}
                onStoreIngested={handleStoreIngested}
                onRefresh={() => setReloadKey((k) => k + 1)}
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

function AuthScreen({
  apiUrl,
  urlInput,
  onUrlInputChange,
  onApiUrlSave,
  initialNotice,
  onLoggedIn,
}) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("merchant");
  const [claimStore, setClaimStore] = useState("default");
  const [notice, setNotice] = useState(initialNotice || "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showApiConfig, setShowApiConfig] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setNotice("");
    const activeUrl = cleanUrl(urlInput || apiUrl);
    onApiUrlSave(activeUrl);

    try {
      if (mode === "register") {
        const res = await fetch(`${activeUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            name,
            role,
            store_id: claimStore.trim() || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);

        // Registration complete -> move user cleanly to Sign In step before Dashboard
        const assignedStore = data.stores?.[0] || claimStore.trim() || "your store";
        setPassword("");
        setMode("login");
        setNotice(
          `Account created for ${data.user.email} (store: "${assignedStore}"). Please sign in to open your dashboard.`
        );
        return;
      }

      const res = await fetch(`${activeUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      onLoggedIn(data.access_token, data.user, data.stores);
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-page px-4 py-10 font-sans antialiased">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-mint px-3 py-1 text-xs font-semibold text-pine-dark">
            <User className="h-3.5 w-3.5" />
            D2C Repeat-Revenue Analytics
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink">Store insights</h1>
          <p className="mt-1 text-sm text-muted">
            Discover what to sell first, next, and together from your store's order history.
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 rounded-xl border border-line bg-page p-1"
          >
            {[
              ["login", "Sign in"],
              ["register", "Create account"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => {
                  setMode(id);
                  setErr("");
                }}
                className={`rounded-lg py-2 text-sm font-semibold ${
                  mode === id ? "bg-pine text-white" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {notice && (
            <p className="mt-4 rounded-xl bg-mint px-3.5 py-2.5 text-xs font-medium text-pine-dark">
              {notice}
            </p>
          )}

          {err && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {err}
            </p>
          )}

          <form onSubmit={submit} className="mt-5 space-y-4">
            {mode === "register" && (
              <>
                <label className="block text-xs font-semibold text-muted">
                  Your name
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-muted">
                    Account type
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                    >
                      <option value="merchant">Brand / Merchant</option>
                      <option value="agency">Agency</option>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-muted">
                    Store workspace ID
                    <input
                      type="text"
                      value={claimStore}
                      onChange={(e) => setClaimStore(e.target.value)}
                      placeholder="my-brand"
                      className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                    />
                  </label>
                </div>
              </>
            )}

            <label className="block text-xs font-semibold text-muted">
              Work email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@brand.com"
                className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
              />
            </label>

            <label className="block text-xs font-semibold text-muted">
              Password
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-pine px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
              {busy
                ? "Please wait..."
                : mode === "register"
                  ? "Register account"
                  : "Sign in to dashboard"}
            </button>
          </form>

          {!ENV_API_URL && (
            <div className="mt-5 border-t border-line pt-3 text-center">
              <button
                type="button"
                onClick={() => setShowApiConfig((v) => !v)}
                className="text-xs font-medium text-muted hover:text-ink"
              >
                {showApiConfig ? "Hide API server settings" : `API server: ${apiUrl}`}
              </button>
              {showApiConfig && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => onUrlInputChange(e.target.value)}
                    placeholder="http://127.0.0.1:8000"
                    className="min-w-0 flex-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => onApiUrlSave(urlInput)}
                    className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-pine"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CsvImportCard({ apiUrl, apiKey, authToken, storeId, onStoreIngested }) {
  const [targetStore, setTargetStore] = useState(storeId || "default");
  const [importMode, setImportMode] = useState("replace");
  const [preset, setPreset] = useState("auto");
  const [excludeNonMerchandise, setExcludeNonMerchandise] = useState(true);
  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [columnMapping, setColumnMapping] = useState({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ type: "", text: "" });

  const preview = useMemo(() => parseCsvPreview(csvText, 4), [csvText]);

  const applyDetectedMapping = (text, nextPreset, storeName) => {
    const parsed = parseCsvPreview(text, 4);
    if (!parsed) {
      setColumnMapping({});
      return;
    }
    const saved = nextPreset === "auto" ? loadSavedMapping(storeName) : null;
    setColumnMapping(autoMapColumns(parsed.headers, nextPreset, saved));
  };

  const loadSelectedFile = async (file) => {
    if (!file) return;
    setStatus({ type: "", text: "" });
    const isExcel = /\.(xlsx|xlsm)$/i.test(file.name);
    if (isExcel) {
      setBusy(true);
      try {
        const buffer = await file.arrayBuffer();
        const headers = { "Content-Type": "application/json" };
        if (apiKey) headers["X-API-Key"] = apiKey;
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`${apiUrl}/ingest/parse-excel`, {
          method: "POST",
          headers,
          body: JSON.stringify({ file_base64: arrayBufferToBase64(buffer) }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
        setFileName(file.name);
        setCsvText(data.csv_text);
        applyDetectedMapping(data.csv_text, preset, targetStore);
      } catch (err) {
        setStatus({ type: "error", text: `Could not read Excel file: ${err.message}` });
      } finally {
        setBusy(false);
      }
      return;
    }

    const text = await file.text();
    setFileName(file.name);
    setCsvText(text);
    applyDetectedMapping(text, preset, targetStore);
  };

  const missingRequired = useMemo(() => {
    if (!preview) return [];
    return getMissingRequiredFields(columnMapping);
  }, [preview, columnMapping]);

  const readyToImport = Boolean(preview && preview.totalRows > 0 && missingRequired.length === 0);

  const handleIngest = async (event) => {
    event.preventDefault();
    if (!csvText.trim()) {
      setStatus({ type: "error", text: "Choose a CSV or Excel file first." });
      return;
    }
    if (!readyToImport) {
      setStatus({
        type: "error",
        text: `Match required columns before importing: ${missingRequired.join(", ")}`,
      });
      return;
    }

    setBusy(true);
    setStatus({ type: "", text: "" });
    try {
      const store = targetStore.trim() || "default";
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers["X-API-Key"] = apiKey;
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`${apiUrl}/ingest/csv`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          csv_text: csvText,
          store_id: store,
          mode: importMode,
          column_mapping: columnMapping,
          exclude_non_merchandise: excludeNonMerchandise,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      saveStoreMapping(store, columnMapping);
      const hygieneNotes = [];
      if (data.excluded_non_merchandise_rows) {
        hygieneNotes.push(`${data.excluded_non_merchandise_rows} non-merchandise rows filtered`);
      }
      if (data.skipped_rows) {
        hygieneNotes.push(`${data.skipped_rows} cancelled/blank rows skipped`);
      }
      if (data.subscription_rows_detected) {
        hygieneNotes.push(`${data.subscription_rows_detected} subscription lines tagged`);
      }
      const notesSuffix = hygieneNotes.length ? ` (${hygieneNotes.join(", ")})` : "";
      const mergeInfo = data.merge || {};
      const actionNote =
        data.mode === "append"
          ? `Merged ${mergeInfo.added_rows ?? data.rows_ingested} new & ${mergeInfo.updated_rows ?? 0} updated order lines (${mergeInfo.total_rows ?? data.rows_ingested} total in "${data.store_id}")`
          : `Replaced "${data.store_id}" with ${data.rows_ingested} order rows`;
      setStatus({
        type: "ok",
        text: `${actionNote}${notesSuffix}: ${data.stats.products} products, ${data.stats.customers} customers, ${data.stats.repeat_transitions} repeat journeys.`,
      });
      onStoreIngested(data.store_id);
    } catch (err) {
      setStatus({ type: "error", text: `Import failed: ${err.message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold">
            <FileSpreadsheet className="h-4 w-4 text-pine" />
            Import any store orders CSV or Excel (.xlsx)
          </h2>
          <p className="mt-1 text-sm text-muted">
            Upload a Shopify, WooCommerce, Kaggle, or custom spreadsheet — match your columns below and import your order history.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadTemplateCsv}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-pine"
        >
          <Download className="h-3.5 w-3.5" />
          Download template CSV
        </button>
      </div>

      <form onSubmit={handleIngest} className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="text-sm font-medium text-muted">
            Store name
            <input
              type="text"
              value={targetStore}
              onChange={(e) => setTargetStore(e.target.value)}
              placeholder="default"
              className="ml-2 w-36 rounded-lg border border-line bg-page px-3 py-1.5 text-sm font-medium text-ink"
            />
          </label>

          <label className="text-sm font-medium text-muted">
            Export format
            <select
              value={preset}
              onChange={(e) => {
                const nextPreset = e.target.value;
                setPreset(nextPreset);
                applyDetectedMapping(csvText, nextPreset, targetStore);
              }}
              className="ml-2 rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm font-medium text-ink"
            >
              {PRESET_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="text-xs font-semibold text-pine hover:underline"
          >
            {pasteOpen ? "Hide text box" : "Or paste CSV text"}
          </button>
        </div>

        <div
          role="radiogroup"
          aria-label="Import mode"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {[
            [
              "replace",
              "Replace store data",
              "Clears existing orders in this store and rebuilds your insights from this file.",
            ],
            [
              "append",
              "Append / merge new orders",
              "Keeps prior orders, deduplicates by Order ID + SKU, and recalculates cross-order scores.",
            ],
          ].map(([modeVal, title, desc]) => {
            const active = importMode === modeVal;
            return (
              <button
                key={modeVal}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setImportMode(modeVal)}
                className={`rounded-xl border p-3 text-left ${
                  active ? "border-pine bg-mint/60" : "border-line bg-page hover:border-pine/50"
                }`}
              >
                <span className="block text-sm font-semibold text-ink">{title}</span>
                <span className="mt-0.5 block text-xs text-muted">{desc}</span>
              </button>
            );
          })}
        </div>

        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            loadSelectedFile(e.dataTransfer.files?.[0]);
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page px-4 py-6 text-center hover:border-pine"
        >
          <Upload className="h-6 w-6 text-pine" />
          <span className="mt-2 text-sm font-semibold">
            {fileName
              ? `Selected: ${fileName}`
              : "Click to choose a .csv or .xlsx file, or drag and drop it here"}
          </span>
          <span className="mt-1 text-xs text-muted">
            Supports custom column names, currency symbols ($18.00), and common date formats
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => loadSelectedFile(e.target.files?.[0])}
            className="hidden"
          />
        </label>

        {pasteOpen && (
          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => {
              const text = e.target.value;
              setFileName("");
              setCsvText(text);
              applyDetectedMapping(text, preset, targetStore);
            }}
            placeholder={CSV_TEMPLATE}
            className="w-full rounded-xl border border-line bg-page p-3 font-mono text-xs"
          />
        )}

        {preview && (
          <div className="space-y-4 rounded-xl border border-line bg-page p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className={`flex items-center gap-2 text-xs font-semibold ${
                  readyToImport ? "text-pine-dark" : "text-gold"
                }`}
              >
                {readyToImport ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {preview.totalRows} rows detected — all required columns matched.
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    Match required columns: {missingRequired.join(", ")}
                  </>
                )}
              </div>
              <span className="text-xs text-muted">
                Saved per store for future uploads
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-3">
              {CANONICAL_FIELDS.map((field) => (
                <label key={field.key} className="block text-xs">
                  <span className="font-semibold text-ink">
                    {field.label}
                    {field.required && <span className="text-gold"> *</span>}
                  </span>
                  <select
                    value={columnMapping[field.key] || ""}
                    onChange={(e) =>
                      setColumnMapping((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="mt-1 block w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-ink"
                  >
                    <option value="">— Not mapped —</option>
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            {preview.rows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-line bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-page text-muted">
                    <tr>
                      <th className="px-3 py-2">Order ID</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2">Price</th>
                      <th className="px-3 py-2">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.rows.map((row, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-1.5 font-medium">
                          {row[columnMapping.order_id] || "—"}
                        </td>
                        <td className="px-3 py-1.5 text-muted">
                          {row[columnMapping.customer_id] || "—"}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row[columnMapping.order_date] || "—"}
                        </td>
                        <td className="px-3 py-1.5 font-mono">
                          {row[columnMapping.sku] || "(auto)"}
                        </td>
                        <td className="px-3 py-1.5">
                          {row[columnMapping.product_name] || row[columnMapping.sku] || "—"}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row[columnMapping.price] || "—"}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row[columnMapping.qty] || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <label className="flex items-center gap-2 text-xs font-medium text-ink">
          <input
            type="checkbox"
            checked={excludeNonMerchandise}
            onChange={(e) => setExcludeNonMerchandise(e.target.checked)}
            className="h-4 w-4 accent-pine"
          />
          Exclude $0 freebies, gift cards &amp; shipping protection (recommended)
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={busy || !readyToImport}
            className="inline-flex items-center gap-2 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
            {busy
              ? "Analyzing orders..."
              : importMode === "append"
                ? "Merge & update insights"
                : "Replace & analyze orders"}
          </button>
        </div>

        {status.text && (
          <p
            className={`text-sm font-medium ${
              status.type === "error" ? "text-red-700" : "text-pine-dark"
            }`}
          >
            {status.text}
          </p>
        )}
      </form>
    </section>
  );
}

function Products({
  skus,
  selected,
  onSelect,
  sortBy,
  onSortChange,
  apiUrl,
  authToken,
  storeId,
  reloadKey,
}) {
  const metricForBar = (p) => {
    if (sortBy === "first_order") return p.first_order_repeat_rate || 0;
    if (sortBy === "ltv") return p.downstream_margin || 0;
    if (sortBy === "margin") return p.margin || 0;
    if (sortBy === "bridge") return p.bridge_score || 0;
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
                    <span className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span>{p.name}</span>
                      {p.is_bridge_sku && (
                        <span className="rounded-full bg-mint px-2 py-0.5 text-[11px] font-semibold text-pine-dark">
                          Cross-category
                        </span>
                      )}
                      {p.sample_confidence === "low" && (
                        <span
                          title={`Only ${p.first_order_buyers || 0} first-order buyers — scores smoothed toward store average`}
                          className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-semibold text-gold"
                        >
                          Low sample ({p.first_order_buyers || 0})
                        </span>
                      )}
                      {p.sample_confidence === "medium" && (
                        <span
                          title={`${p.first_order_buyers || 0} first-order buyers — moderately smoothed`}
                          className="rounded-full border border-line bg-page px-2 py-0.5 text-[11px] font-medium text-muted"
                        >
                          Medium sample ({p.first_order_buyers || 0})
                        </span>
                      )}
                      {p.cost_estimated && (
                        <span
                          title="Unit cost was not provided in the CSV and was estimated at 35% of price"
                          className="rounded-full border border-line bg-page px-2 py-0.5 text-[11px] font-medium text-muted"
                        >
                          Est. margin
                        </span>
                      )}
                      {p.toxic_warning && (
                        <span className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-semibold text-gold">
                          {percent(p.return_rate)} returns
                        </span>
                      )}
                      {p.inventory_qty === 0 && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                          Out of stock
                        </span>
                      )}
                      {p.stockout_risk === "low_runway" && p.days_of_stock_left != null && (
                        <span
                          title={`${p.inventory_qty} units left at ${p.daily_velocity}/day 30-day velocity`}
                          className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-semibold text-gold"
                        >
                          Low stock ({Math.round(p.days_of_stock_left)}d left)
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted sm:text-sm">
                      {p.category}, {money(p.price)} · {percent(p.margin_pct)} margin
                      {p.first_order_repeat_rate > 0 &&
                        ` · ${percent(p.first_order_repeat_rate)} 1st-order repeat`}
                      {(p.smoothed_max_cpa_ltv ?? p.max_cpa_ltv) > 0 && (
                        <span
                          title={
                            p.smoothed_max_cpa_ltv != null && p.max_cpa_ltv != null
                              ? `Smoothed safe max CPA: ${money(p.smoothed_max_cpa_ltv)} (raw: ${money(p.max_cpa_ltv)})`
                              : undefined
                          }
                        >
                          {` · ${money(p.smoothed_max_cpa_ltv ?? p.max_cpa_ltv)} safe max CPA`}
                        </span>
                      )}
                      {p.avg_rating != null && ` · ${p.avg_rating}★`}
                    </span>
                  </span>
                  <span className="w-24 shrink-0 sm:w-36" title={`Cold-ad entry score ${p.gateway_score}`}>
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
                          : sortBy === "bridge"
                            ? `${p.cross_persona_links || 0} cross-groups`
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
          key={`${selected.sku}-${apiUrl}-${storeId}-${authToken}-${reloadKey}`}
          product={selected}
          apiUrl={apiUrl}
          authToken={authToken}
          storeId={storeId}
        />
        <ProductGraphExplorer
          key={`graph-${selected.sku}-${apiUrl}-${storeId}-${authToken}-${reloadKey}`}
          sku={selected.sku}
          apiUrl={apiUrl}
          authToken={authToken}
          storeId={storeId}
          onPickSku={pick}
        />
        <CartUpsellSimulator
          skus={skus}
          selectedSku={selected.sku}
          apiUrl={apiUrl}
          authToken={authToken}
          storeId={storeId}
        />
      </div>
    </div>
  );
}

function ProductGraphExplorer({ sku, apiUrl, authToken, storeId, onPickSku }) {
  const [journey, setJourney] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(
      `${apiUrl}/journeys/${encodeURIComponent(sku)}?store_id=${encodeURIComponent(storeId)}`,
      {
        signal: controller.signal,
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then(setJourney)
      .catch(() => {});
    return () => controller.abort();
  }, [sku, apiUrl, authToken, storeId]);

  if (!journey) return null;

  const nextLinks = (journey.next_links || []).slice(0, 3);
  const bundleLinks = (journey.bundle_links || [])
    .filter((b) => !nextLinks.some((n) => n.sku === b.sku))
    .slice(0, 3);

  const neighbors = [
    ...nextLinks.map((n, idx) => ({
      ...n,
      kind: "next",
      label: `${n.transitions}x · Day ${Math.round(n.median_days || 28)}`,
      x: 315,
      y: 42 + idx * 54,
    })),
    ...bundleLinks.map((b, idx) => ({
      ...b,
      kind: "bundle",
      label: `${percent(b.score)} match`,
      x: 55,
      y: 42 + idx * 54,
    })),
  ];

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">Next-order &amp; bundle map</h3>
        {journey.center?.is_bridge_sku && (
          <span className="rounded-full bg-mint px-2 py-0.5 text-[11px] font-semibold text-pine-dark">
            Cross-category
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">
        Left: similar bundle pairs. Right: repeat next-order paths. Click any node to inspect.
      </p>

      <svg viewBox="0 0 380 190" className="mt-3 w-full rounded-xl border border-line bg-page">
        {neighbors.map((nb) => {
          const isNext = nb.kind === "next";
          return (
            <g key={`${nb.kind}-${nb.sku}`}>
              <line
                x1={190}
                y1={95}
                x2={nb.x}
                y2={nb.y}
                stroke={isNext ? "#1f5c45" : "#855309"}
                strokeWidth={isNext ? 2 : 1.5}
                strokeDasharray={isNext ? undefined : "4 3"}
              />
              <text
                x={(190 + nb.x) / 2}
                y={(95 + nb.y) / 2 - 4}
                textAnchor="middle"
                fill="#5b6963"
                fontSize="8.5"
              >
                {nb.label}
              </text>
              <g
                onClick={() => onPickSku(nb.sku)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={nb.x - 42}
                  y={nb.y - 14}
                  width="84"
                  height="28"
                  rx="8"
                  fill="#ffffff"
                  stroke={isNext ? "#1f5c45" : "#dde4e0"}
                />
                <text
                  x={nb.x}
                  y={nb.y + 3}
                  textAnchor="middle"
                  fill="#17211d"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {nb.sku}
                </text>
              </g>
            </g>
          );
        })}

        <g>
          <circle cx={190} cy={95} r={28} fill="#1f5c45" />
          <text
            x={190}
            y={98}
            textAnchor="middle"
            fill="#ffffff"
            fontSize="10"
            fontWeight="700"
          >
            {journey.center.sku}
          </text>
        </g>
      </svg>

      {journey.paths && journey.paths.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h4 className="text-xs font-semibold text-muted">
            Top 3-order customer paths ({journey.starters} starter buyers)
          </h4>
          <ul className="mt-2 space-y-1.5 text-xs">
            {journey.paths.slice(0, 4).map((p, idx) => (
              <li key={idx} className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-ink">
                  {p.steps.map((s) => s.sku).join(" → ")}
                </span>
                <span className="shrink-0 font-semibold text-pine tabular-nums">
                  {p.customers} ({percent(p.share)})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function NextOffer({ product, apiUrl, authToken, storeId }) {
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(
      `${apiUrl}/recommend/${encodeURIComponent(product.sku)}?store_id=${encodeURIComponent(storeId)}`,
      {
        signal: controller.signal,
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      }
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
  }, [apiUrl, authToken, storeId, product.sku]);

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

function CartUpsellSimulator({ skus, selectedSku, apiUrl, authToken, storeId }) {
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

  const cartKey = `${apiUrl}|${storeId}|${authToken}|${cartSkus.join(",")}`;
  const busy = liveRecs.key !== cartKey;

  useEffect(() => {
    const controller = new AbortController();
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch(`${apiUrl}/recommend/cart?store_id=${encodeURIComponent(storeId)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ skus: cartSkus, store_id: storeId, limit: 3 }),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : { recommendations: [] }))
      .then((d) => setLiveRecs({ key: cartKey, items: d.recommendations || [] }))
      .catch(() => {
        if (!controller.signal.aborted) setLiveRecs({ key: cartKey, items: [] });
      });
    return () => controller.abort();
  }, [cartKey, cartSkus, apiUrl, authToken, storeId]);

  const recs = liveRecs.items;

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

function Bundles({ bundles, kits, upgrades }) {
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const isHidden = (b) => b.insight_type === "hidden_cross_order_bundle";
  const shown = hiddenOnly ? bundles.filter(isHidden) : bundles;

  return (
    <div className="space-y-8">
      {upgrades.length > 0 && (
        <section>
          <h2 className="text-base font-bold">Entry → Full-Size Upgrade Paths</h2>
          <p className="mt-1 mb-4 text-sm text-muted">
            Lower-priced starter SKUs that graduate buyers into higher-ticket products in later orders.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Entry SKU</th>
                  <th className="px-4 py-3">Upgrades to</th>
                  <th className="px-4 py-3">Buyers</th>
                  <th className="px-4 py-3">Timing</th>
                  <th className="px-4 py-3 text-right">Order lift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {upgrades.slice(0, 6).map((u) => (
                  <tr key={`${u.from_sku}-${u.to_sku}`}>
                    <td className="px-4 py-3">
                      <span className="font-semibold">{u.from_name}</span>{" "}
                      <span className="text-xs text-muted">({money(u.from_price)})</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-pine-dark">{u.to_name}</span>{" "}
                      <span className="text-xs text-muted">({money(u.to_price)})</span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{u.transitions}x</td>
                    <td className="px-4 py-3 tabular-nums">
                      {u.median_days ? `Day ${Math.round(u.median_days)}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-pine tabular-nums">
                      +{money(u.price_lift)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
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
  const [organicOnly, setOrganicOnly] = useState(false);
  if (items.length === 0) {
    return <Empty>No same-SKU repeat reorders recorded yet.</Empty>;
  }

  const shown = organicOnly
    ? items.filter((item) => (item.organic_reorder_count ?? item.reorder_count ?? 0) > 0)
    : items;

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Products customers reorder over time. Ideal candidates for Subscribe &amp; Save or timed refill reminders.
        </p>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={organicOnly}
            onChange={(e) => setOrganicOnly(e.target.checked)}
            className="h-4 w-4 accent-pine"
          />
          Organic reorders only (hide auto-renew subscriptions)
        </label>
      </div>
      {shown.length === 0 ? (
        <Empty>No organic (non-subscription) reorders found yet.</Empty>
      ) : (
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
              {shown.map((item) => {
                const subShare = Number(item.subscription_share || 0);
                const displayCount = organicOnly
                  ? item.organic_reorder_count ?? item.reorder_count
                  : item.reorder_count;
                const cadenceDays = organicOnly
                  ? item.organic_median_reorder_days || item.median_reorder_days || item.avg_reorder_days || 30
                  : item.median_reorder_days || item.avg_reorder_days || 30;
                return (
                  <tr key={item.sku}>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                        <span>{item.name}</span>
                        {subShare > 0 && (
                          <span className="rounded-full bg-mint px-2 py-0.5 text-[11px] font-semibold text-pine-dark">
                            {percent(subShare)} auto-renew
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted">
                        {item.sku} · {item.category}
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <span className="font-semibold">{displayCount}</span>
                      {!organicOnly && subShare > 0 && (
                        <span className="block text-xs text-muted">
                          {item.organic_reorder_count ?? 0} organic · {item.subscription_reorder_count ?? 0} sub
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{item.reorder_customers}</td>
                    <td className="px-4 py-3 tabular-nums">
                      Every {Math.round(cadenceDays)} days
                      {!organicOnly && item.organic_median_reorder_days && subShare > 0 && (
                        <span className="block text-xs text-muted">
                          Organic: {Math.round(item.organic_median_reorder_days)}d
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{money(item.margin)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-pine tabular-nums">
                      {money(item.replenishment_revenue)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Groups({
  personas,
  segments,
  channels,
  discountImpact,
  futureVips,
  cohortCompare,
  windowDays,
  onWindowChange,
  apiUrl,
  authToken,
  storeId,
}) {
  const summary = segments?.summary || {};
  const atRisk = segments?.at_risk_customers || [];
  const recentCohort = cohortCompare?.recent || {};
  const priorCohort = cohortCompare?.prior || {};
  const deltas = cohortCompare?.deltas || {};

  const exportPersonaAudience = (personaId) => {
    openWithAuth(
      `${apiUrl}/exports/meta-audiences?store_id=${encodeURIComponent(storeId)}&persona_id=${personaId}&format=csv`,
      authToken
    );
  };

  return (
    <div className="space-y-8">
      {recentCohort.orders > 0 && (
        <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Cohort window comparison</h2>
              <p className="text-xs text-muted">
                {recentCohort.start_date} – {recentCohort.end_date} vs prior {windowDays} days ({priorCohort.start_date} – {priorCohort.end_date})
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-muted">
              Window
              <select
                value={windowDays}
                onChange={(e) => onWindowChange(Number(e.target.value))}
                className="rounded-lg border border-line bg-page px-2.5 py-1 text-sm font-semibold text-ink"
              >
                <option value={30}>30 days</option>
                <option value={60}>60 days</option>
                <option value={90}>90 days</option>
              </select>
            </label>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            {[
              ["Revenue", money(recentCohort.revenue), `${Math.round((deltas.revenue_pct || 0) * 100)}% vs prior`],
              ["Orders", recentCohort.orders, `${Math.round((deltas.orders_pct || 0) * 100)}% vs prior`],
              ["AOV", money(recentCohort.aov), `${Math.round((deltas.aov_pct || 0) * 100)}% vs prior`],
              [
                "Repeat buyer rate",
                percent(recentCohort.repeat_rate),
                `${deltas.repeat_rate_pts >= 0 ? "+" : ""}${Math.round((deltas.repeat_rate_pts || 0) * 100)} pts vs prior`,
              ],
            ].map(([lbl, val, delta]) => (
              <div key={lbl} className="rounded-xl border border-line bg-page p-3.5">
                <p className="text-xs text-muted">{lbl}</p>
                <p className="mt-1 text-lg font-bold tabular-nums">{val}</p>
                <p className="text-xs font-medium text-pine-dark">{delta}</p>
              </div>
            ))}
          </div>
        </section>
      )}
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
          Customer groups who buy similar products. Export any group as a Meta lookalike or Klaviyo campaign seed.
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

      {channels.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Channel & promo ROI</h2>
          <p className="mb-4 text-sm text-muted">
            Which acquisition channels bring 3+ order VIPs vs. discount-driven 1-time buyers.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3">Buyers</th>
                  <th className="px-4 py-3">Repeat rate</th>
                  <th className="px-4 py-3">VIP rate</th>
                  <th className="px-4 py-3">Avg discount</th>
                  <th className="px-4 py-3 text-right">Avg LTV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {channels.map((ch) => (
                  <tr key={ch.channel}>
                    <td className="px-4 py-3 font-semibold">{ch.channel}</td>
                    <td className="px-4 py-3 tabular-nums">{ch.customers}</td>
                    <td className="px-4 py-3 tabular-nums">{percent(ch.repeat_rate)}</td>
                    <td className="px-4 py-3 font-semibold text-pine tabular-nums">
                      {percent(ch.vip_rate)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{ch.avg_discount_pct}%</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {money(ch.avg_ltv)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {discountImpact.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Discount vs. full-price repeat quality</h2>
          <p className="mb-4 text-sm text-muted">
            See whether promo-code buyers come back at full price or churn after one discounted order.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Offer tier</th>
                  <th className="px-4 py-3">Buyers</th>
                  <th className="px-4 py-3">Repeat rate</th>
                  <th className="px-4 py-3">VIP rate</th>
                  <th className="px-4 py-3">Avg margin</th>
                  <th className="px-4 py-3 text-right">Avg LTV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {discountImpact.map((d) => (
                  <tr key={d.tier}>
                    <td className="px-4 py-3 font-semibold">{d.tier}</td>
                    <td className="px-4 py-3 tabular-nums">{d.customers}</td>
                    <td className="px-4 py-3 tabular-nums">{percent(d.repeat_rate)}</td>
                    <td className="px-4 py-3 font-semibold text-pine tabular-nums">
                      {percent(d.vip_rate)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{money(d.avg_margin)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {money(d.avg_ltv)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {futureVips.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Hidden future VIPs</h2>
          <p className="mb-4 text-sm text-muted">
            1-order buyers whose product + channel signature matches your 3+ order VIP cohort.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">1st product</th>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3">Spend</th>
                  <th className="px-4 py-3 text-right">VIP similarity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {futureVips.slice(0, 8).map((fv) => (
                  <tr key={fv.customer_id}>
                    <td className="px-4 py-3 font-semibold">{fv.customer_id}</td>
                    <td className="px-4 py-3 font-mono text-xs">{fv.first_order_sku}</td>
                    <td className="px-4 py-3 text-muted">{fv.traffic_source}</td>
                    <td className="px-4 py-3 tabular-nums">{money(fv.total_spend)}</td>
                    <td className="px-4 py-3 text-right">
                      <span className="rounded-full bg-mint px-2.5 py-0.5 text-xs font-semibold text-pine-dark tabular-nums">
                        {percent(fv.future_vip_score)} match
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
  apiUrl,
  apiKey,
  authToken,
  storeId,
  skus,
  attribution,
  onStoreIngested,
  onRefresh,
}) {
  const [gdsMsg, setGdsMsg] = useState("");
  const [gdsBusy, setGdsBusy] = useState(false);

  const [eventSource, setEventSource] = useState("gateway_ad");
  const [eventType, setEventType] = useState("conversion");
  const [eventSku, setEventSku] = useState(skus[0]?.sku || "");
  const [eventRevenue, setEventRevenue] = useState("56");

  const authHeaders = () => {
    const h = { "Content-Type": "application/json" };
    if (apiKey) h["X-API-Key"] = apiKey;
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  };

  const handleRunGds = async () => {
    setGdsBusy(true);
    setGdsMsg("");
    try {
      const res = await fetch(
        `${apiUrl}/pipeline/run-gds?store_id=${encodeURIComponent(storeId)}`,
        { method: "POST", headers: authHeaders() }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setGdsMsg(
        `Aura GDS finished for "${storeId}": ${data.products_scored} products scored, ${data.persona_clusters} clusters.`
      );
      onRefresh();
    } catch (err) {
      setGdsMsg(`GDS run skipped/failed: ${err.message}`);
    } finally {
      setGdsBusy(false);
    }
  };

  const handleRecordEvent = async (e) => {
    e.preventDefault();
    const rev = eventType === "conversion" ? Number(eventRevenue) || 0 : 0;
    try {
      const res = await fetch(`${apiUrl}/attribution/events`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          store_id: storeId,
          event_type: eventType,
          source: eventSource,
          sku: eventSku || null,
          revenue: rev,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.detail || `Status ${res.status}`);
      }
      onRefresh();
    } catch (err) {
      setGdsMsg(`Could not record event: ${err.message}`);
    }
  };

  const totals = attribution?.totals || {};

  return (
    <div className="space-y-8">
      <CsvImportCard
        apiUrl={apiUrl}
        apiKey={apiKey}
        authToken={authToken}
        storeId={storeId}
        onStoreIngested={onStoreIngested}
      />

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h2 className="text-base font-bold">One-click marketing &amp; audit exports</h2>
          <p className="mt-1 text-sm text-muted">
            Push repeat-purchase insights into Klaviyo/Meta or print a client-ready Executive Audit Report.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                openWithAuth(
                  `${apiUrl}/exports/klaviyo?store_id=${encodeURIComponent(storeId)}&format=csv`,
                  authToken
                )
              }
              className="inline-flex items-center gap-2 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark"
            >
              <Download className="h-4 w-4" />
              Klaviyo flow triggers CSV
            </button>
            <button
              type="button"
              onClick={() =>
                openWithAuth(
                  `${apiUrl}/exports/klaviyo-profiles?store_id=${encodeURIComponent(storeId)}&format=csv`,
                  authToken
                )
              }
              className="inline-flex items-center gap-2 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark"
            >
              <Download className="h-4 w-4" />
              Klaviyo customer profiles CSV
            </button>
            <button
              type="button"
              onClick={() =>
                openWithAuth(
                  `${apiUrl}/exports/meta-audiences?store_id=${encodeURIComponent(storeId)}&format=csv`,
                  authToken
                )
              }
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-pine"
            >
              <Download className="h-4 w-4" />
              Meta audience seed CSV
            </button>
            <button
              type="button"
              onClick={() =>
                openWithAuth(
                  `${apiUrl}/exports/audit-report?store_id=${encodeURIComponent(storeId)}&format=html`,
                  authToken
                )
              }
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold hover:border-pine"
            >
              <FileText className="h-4 w-4" />
              Executive audit report (HTML/PDF)
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h2 className="text-base font-bold">Advanced cloud recalculation (optional)</h2>
          <p className="mt-1 text-sm text-muted">
            Optional: run cloud-scale clustering and similarity recalculation for very large catalogs.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={gdsBusy}
              onClick={handleRunGds}
              className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-pine disabled:opacity-60"
            >
              {gdsBusy ? "Recalculating..." : `Run cloud recalculation for "${storeId}"`}
            </button>
          </div>
          {gdsMsg && <p className="mt-3 text-xs font-medium text-pine-dark">{gdsMsg}</p>}
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
        <h2 className="text-base font-bold">Shopify Cart Drawer Upsell Widget</h2>
        <p className="mt-1 text-sm text-muted">
          Paste this snippet into your Shopify theme's cart drawer template to show stock-safe, exclusions-aware upsells automatically.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-xl border border-line bg-page p-3 font-mono text-xs text-ink">
{`<div id="si-cart-upsells" class="si-upsells"></div>
<script>
(async function () {
  const cart = await fetch('/cart.js').then(r => r.json());
  const skus = cart.items.map(i => i.sku).filter(Boolean);
  if (!skus.length) return;
  const res = await fetch("${apiUrl}/recommend/cart?store_id=${encodeURIComponent(storeId)}", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ skus, limit: 3 })
  }).then(r => r.json());
  const el = document.getElementById('si-cart-upsells');
  if (!el || !res.recommendations?.length) return;
  el.innerHTML = '<h4>Complete your routine</h4>' + res.recommendations.map(r =>
    '<div style="display:flex;justify-content:space-between;padding:6px 0">' +
    '<span>' + r.name + '</span><strong>$' + Number(r.price).toFixed(2) + '</strong></div>'
  ).join('');
})();
</script>`}
        </pre>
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
              {(attribution?.by_source || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-sm text-muted">
                    No attribution events logged for "{storeId}" yet.
                  </td>
                </tr>
              ) : (
                (attribution?.by_source || []).map((row) => (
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
