import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, LogOut, Upload, User } from "lucide-react";
import { ENV_API_URL, loadAuthToken, saveAuthToken } from "./api/client";
import AuthScreen from "./components/AuthScreen";
import EmptyOnboarding from "./components/EmptyOnboarding";
import AccountPage from "./pages/AccountPage";
import BundlesPage from "./pages/BundlesPage";
import CustomersPage from "./pages/CustomersPage";
import DashboardPage from "./pages/DashboardPage";
import ExportsPage from "./pages/ExportsPage";
import ImportPage from "./pages/ImportPage";
import ProductsPage from "./pages/ProductsPage";
import RefillsPage from "./pages/RefillsPage";
import { cleanUrl } from "./utils/format";

const TABS = [
  { id: "dashboard", label: "Dashboard" },
  { id: "products", label: "Products" },
  { id: "bundles", label: "Bundles" },
  { id: "refills", label: "Refills" },
  { id: "customers", label: "Customers & Promos" },
  { id: "exports", label: "Campaigns & Exports" },
  { id: "import", label: "Import Orders" },
  { id: "account", label: "Account" },
];

function readResetTokenFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const token = (params.get("reset_token") || "").trim();
    if (token) {
      params.delete("reset_token");
      const next = params.toString();
      const cleanPath = `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash || ""}`;
      window.history.replaceState({}, "", cleanPath);
    }
    return token;
  } catch {
    return "";
  }
}

export default function App() {
  const [urlInput, setUrlInput] = useState(ENV_API_URL || "http://127.0.0.1:8000");
  const [apiUrl, setApiUrl] = useState(cleanUrl(urlInput));
  const [resetToken, setResetToken] = useState(readResetTokenFromUrl);
  const [authToken, setAuthToken] = useState(() => (resetToken ? "" : loadAuthToken()));
  const [authUser, setAuthUser] = useState(null);
  const [authNotice, setAuthNotice] = useState("");
  const [storeId, setStoreId] = useState("");
  const [windowDays, setWindowDays] = useState(60);
  const [sortBy, setSortBy] = useState("gateway_score");
  const [reloadKey, setReloadKey] = useState(0);

  const [liveData, setLiveData] = useState(null);
  const [result, setResult] = useState({ key: null, error: "" });
  const [slowKey, setSlowKey] = useState(null);

  const [tab, setTab] = useState("dashboard");
  const [pickedSku, setPickedSku] = useState(null);

  const requestKey = `${apiUrl}|${storeId}|${sortBy}|${windowDays}|${authToken}|${reloadKey}`;
  const settled = result.key === requestKey;
  const loading = Boolean(authToken && apiUrl) && !settled;
  const wakingUp = loading && slowKey === requestKey;
  const error = !apiUrl
    ? "Connection address is missing."
    : settled
      ? result.error
      : "";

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
      if (res.status === 401) throw new Error("AUTH_EXPIRED");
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
        allowedStores.length > 0 && (!storeId || !allowedStores.includes(storeId))
          ? allowedStores[0]
          : storeId || "my-store";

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
          error: `Couldn't load store data. Make sure the backend server is running. (${err.message})`,
        });
      })
      .finally(() => clearTimeout(wakeTimer));

    return () => {
      clearTimeout(wakeTimer);
      controller.abort();
    };
  }, [apiUrl, storeId, sortBy, windowDays, authToken, reloadKey]);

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
    setTab("dashboard");
    setReloadKey((k) => k + 1);
  };

  if (!authToken || resetToken) {
    return (
      <AuthScreen
        apiUrl={apiUrl}
        urlInput={urlInput}
        onUrlInputChange={setUrlInput}
        onApiUrlSave={(next) => setApiUrl(cleanUrl(next))}
        initialNotice={authNotice}
        initialResetToken={resetToken}
        onResetComplete={() => setResetToken("")}
        onLoggedIn={(token, user, stores) => {
          setResetToken("");
          setAuthNotice("");
          saveAuthToken(token);
          setAuthToken(token);
          setAuthUser(user);
          setLiveData(null);
          setTab("dashboard");
          if (stores?.length) setStoreId(stores[0]);
          setReloadKey((k) => k + 1);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-page font-sans antialiased">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-lg font-bold text-ink">Blutrix Store Insights</h1>
            <p className="text-sm text-muted">What to sell first, next, and together</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {storeOptions.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted">Store</span>
                <select
                  value={storeId}
                  onChange={(e) => {
                    setStoreId(e.target.value);
                    setPickedSku(null);
                    setTab("dashboard");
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

            <button
              type="button"
              onClick={() => setTab("import")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-pine px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-pine-dark"
            >
              <Upload className="h-4 w-4" />
              Import orders
            </button>

            <button
              type="button"
              onClick={() => setTab("account")}
              title={authUser ? `Account settings (${authUser.email})` : "Account settings"}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                tab === "account"
                  ? "border-pine bg-mint text-pine-dark"
                  : "border-line bg-page text-ink hover:border-pine"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Account
            </button>

            <button
              type="button"
              onClick={() => {
                saveAuthToken("");
                setAuthToken("");
                setAuthUser(null);
                setLiveData(null);
                setStoreId("");
                setAuthNotice("");
              }}
              title={authUser ? `Signed in as ${authUser.email}` : "Sign out"}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-page px-3 py-1.5 text-xs font-semibold hover:border-pine"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {wakingUp && (
          <p role="status" className="rounded-xl bg-gold-soft px-4 py-3 text-sm text-gold">
            Waking up your store workspace. The first load can take a few seconds.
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
            Loading your store insights...
          </p>
        )}

        {liveData && skus.length === 0 && tab !== "account" && (
          <EmptyOnboarding
            apiUrl={apiUrl}
            apiKey=""
            authToken={authToken}
            storeId={storeId}
            onStoreIngested={handleStoreIngested}
          />
        )}

        {liveData && skus.length === 0 && tab === "account" && (
          <AccountPage
            apiUrl={apiUrl}
            authToken={authToken}
            authUser={authUser}
            stores={liveData.stores || []}
            activeStoreId={storeId}
            onProfileUpdated={(nextToken, nextUser) => {
              saveAuthToken(nextToken);
              setAuthToken(nextToken);
              setAuthUser(nextUser);
            }}
            onStoreRenamed={(oldId, newId) => {
              if (storeId === oldId) setStoreId(newId);
              setReloadKey((k) => k + 1);
            }}
            onStoreCreated={(newId) => {
              setStoreId(newId);
              setReloadKey((k) => k + 1);
            }}
            onStoreDeleted={(deletedId, remaining) => {
              if (storeId === deletedId) setStoreId(remaining[0] || "");
              setReloadKey((k) => k + 1);
            }}
            onAccountDeleted={() => {
              saveAuthToken("");
              setAuthToken("");
              setAuthUser(null);
              setLiveData(null);
              setStoreId("");
              setAuthNotice("Your account has been permanently deleted.");
            }}
          />
        )}

        {liveData && skus.length > 0 && (
          <>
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

            {tab === "dashboard" && (
              <DashboardPage
                skus={skus}
                opportunity={liveData.opportunity}
                segments={liveData.segments}
                discountImpact={liveData.discountImpact || []}
                alerts={liveData.alerts || []}
                apiUrl={apiUrl}
                authToken={authToken}
                storeId={storeId}
                onNavigate={setTab}
                onInspectProduct={(sku) => {
                  setPickedSku(sku);
                  setTab("products");
                }}
              />
            )}

            {tab === "products" && (
              <ProductsPage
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
              <BundlesPage
                bundles={liveData.bundles || []}
                kits={liveData.kits || []}
                upgrades={liveData.upgrades || []}
              />
            )}

            {tab === "refills" && (
              <RefillsPage items={liveData.replenishment || []} />
            )}

            {tab === "customers" && (
              <CustomersPage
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

            {tab === "exports" && (
              <ExportsPage
                apiUrl={apiUrl}
                apiKey=""
                authToken={authToken}
                storeId={storeId}
                skus={skus}
                onRefresh={() => setReloadKey((k) => k + 1)}
              />
            )}

            {tab === "import" && (
              <ImportPage
                apiUrl={apiUrl}
                apiKey=""
                authToken={authToken}
                storeId={storeId}
                onStoreIngested={handleStoreIngested}
              />
            )}

            {tab === "account" && (
              <AccountPage
                apiUrl={apiUrl}
                authToken={authToken}
                authUser={authUser}
                stores={liveData.stores || []}
                activeStoreId={storeId}
                onProfileUpdated={(nextToken, nextUser) => {
                  saveAuthToken(nextToken);
                  setAuthToken(nextToken);
                  setAuthUser(nextUser);
                }}
                onStoreRenamed={(oldId, newId) => {
                  if (storeId === oldId) setStoreId(newId);
                  setReloadKey((k) => k + 1);
                }}
                onStoreCreated={(newId) => {
                  setStoreId(newId);
                  setReloadKey((k) => k + 1);
                }}
                onStoreDeleted={(deletedId, remaining) => {
                  if (storeId === deletedId) setStoreId(remaining[0] || "");
                  setReloadKey((k) => k + 1);
                }}
                onAccountDeleted={() => {
                  saveAuthToken("");
                  setAuthToken("");
                  setAuthUser(null);
                  setLiveData(null);
                  setStoreId("");
                  setAuthNotice("Your account has been permanently deleted.");
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
