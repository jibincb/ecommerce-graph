import { useEffect, useState } from "react";
import { Download, FileText, ShoppingCart } from "lucide-react";
import { openWithAuth } from "../api/client";
import PageHeader from "../components/PageHeader";
import { money } from "../utils/format";

export default function ExportsPage({
  apiUrl,
  apiKey,
  authToken,
  storeId,
  skus,
  onRefresh,
}) {
  const [gdsMsg, setGdsMsg] = useState("");
  const [gdsBusy, setGdsBusy] = useState(false);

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
        `Recalculation finished for "${storeId}": ${data.products_scored} products scored, ${data.persona_clusters} buyer groups.`
      );
      onRefresh();
    } catch (err) {
      setGdsMsg(`Recalculation skipped: ${err.message}`);
    } finally {
      setGdsBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns & Exports"
        purpose="Turn your store insights into live revenue by downloading ready-to-upload lists for Klaviyo and Meta Ads, or embedding live upsells in your Shopify cart drawer."
        action="Download a Klaviyo list or paste the Shopify cart widget into your theme."
      />

      <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
        <h3 className="text-base font-bold">One-click marketing &amp; audit exports</h3>
        <p className="mt-1 text-sm text-muted">
          Export segmented customer lists, post-purchase email triggers, or a printable executive summary.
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
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <CartUpsellSimulator
          skus={skus}
          apiUrl={apiUrl}
          authToken={authToken}
          storeId={storeId}
        />

        <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h3 className="text-base font-bold">Shopify Cart Drawer Upsell Widget</h3>
          <p className="mt-1 text-sm text-muted">
            Paste this snippet into your Shopify theme's cart drawer template to show stock-safe upsells automatically.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-line bg-page p-3 font-mono text-xs text-ink">
{`<div id="si-cart-upsells"></div>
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
    '<span>' + r.name + '</span><strong>₹' + Number(r.price).toFixed(2) + '</strong></div>'
  ).join('');
})();
</script>`}
          </pre>
        </div>
      </section>

      <details className="rounded-2xl border border-line bg-white p-5">
        <summary className="cursor-pointer text-sm font-semibold text-muted hover:text-ink">
          Advanced tools (large catalog recalculation)
        </summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-xs text-muted">
            Optional: run cloud-scale clustering and similarity recalculation for very large catalogs.
          </p>
          <button
            type="button"
            disabled={gdsBusy}
            onClick={handleRunGds}
            className="rounded-lg border border-line px-4 py-2 text-xs font-semibold hover:border-pine disabled:opacity-60"
          >
            {gdsBusy ? "Recalculating..." : `Recalculate "${storeId}"`}
          </button>
        </div>
        {gdsMsg && <p className="mt-2 text-xs font-medium text-pine-dark">{gdsMsg}</p>}
      </details>
    </div>
  );
}

function CartUpsellSimulator({ skus, apiUrl, authToken, storeId }) {
  const [cartSkus, setCartSkus] = useState(() => (skus[0]?.sku ? [skus[0].sku] : []));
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
  const busy = cartSkus.length > 0 && liveRecs.key !== cartKey;

  useEffect(() => {
    if (cartSkus.length === 0) return;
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
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <ShoppingCart className="h-4 w-4 text-pine" />
        <h3 className="text-base font-bold">Live cart upsell tester</h3>
      </div>
      <p className="mt-1 text-sm text-muted">
        Select up to 3 products in a cart to preview what the Shopify widget will recommend.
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
              {p.name}
            </button>
          );
        })}
      </div>

      {busy ? (
        <p className="mt-4 text-xs text-muted">Calculating cart upsells...</p>
      ) : recs.length === 0 ? (
        <p className="mt-4 text-xs text-muted">No additional upsell candidates.</p>
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {recs.slice(0, 3).map((r) => (
            <li key={r.sku} className="flex items-baseline justify-between gap-2 py-2.5 text-sm">
              <span>{r.name}</span>
              <span className="shrink-0 font-semibold text-pine tabular-nums">
                {money(r.price)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
