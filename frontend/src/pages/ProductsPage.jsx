import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import PageHeader from "../components/PageHeader";
import { money, percent } from "../utils/format";

const SORT_OPTIONS = [
  { id: "gateway_score", label: "Repeat driver score" },
  { id: "first_order", label: "% who buy again" },
  { id: "ltv", label: "Follow-on profit" },
  { id: "margin", label: "Profit per unit" },
  { id: "bridge", label: "Cross-category reach" },
];

export default function ProductsPage({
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
    <div className="space-y-6">
      <PageHeader
        title="Starter Products & Follow-Up Offers"
        purpose="Shows which products turn first-time buyers into repeat customers, how much ad spend each product can safely afford, and what to pitch next."
        action="Pick a top-ranked product for cold ads, then use the right-hand panel to set up its post-purchase email."
      />
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">
            Ranked by how reliably each product turns first-time buyers into repeat customers.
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
            const maxAdSpend = p.smoothed_max_cpa_ltv ?? p.max_cpa_ltv;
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
                          title={`Only ${p.first_order_buyers || 0} first-time buyers — estimate smoothed toward store average`}
                          className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-semibold text-gold"
                        >
                          Low data ({p.first_order_buyers || 0} buyers)
                        </span>
                      )}
                      {p.sample_confidence === "medium" && (
                        <span
                          title={`${p.first_order_buyers || 0} first-time buyers`}
                          className="rounded-full border border-line bg-page px-2 py-0.5 text-[11px] font-medium text-muted"
                        >
                          {p.first_order_buyers || 0} buyers
                        </span>
                      )}
                      {p.cost_estimated && (
                        <span
                          title="Unit cost was not in your CSV and was estimated at 35% of price"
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
                          title={`${p.inventory_qty} units left at ${p.daily_velocity}/day recent sales`}
                          className="rounded-full bg-gold-soft px-2 py-0.5 text-[11px] font-semibold text-gold"
                        >
                          Low stock ({Math.round(p.days_of_stock_left)}d left)
                        </span>
                      )}
                    </span>

                    <span className="block text-xs text-muted sm:text-sm">
                      {p.category} · {money(p.price)} · {percent(p.margin_pct)} margin
                      {p.first_order_repeat_rate > 0 &&
                        ` · ${percent(p.first_order_repeat_rate)} buy again`}
                      {maxAdSpend > 0 && ` · Up to ${money(maxAdSpend)} ad spend / buyer`}
                      {p.avg_rating != null && ` · ${p.avg_rating}★`}
                    </span>
                  </span>

                  <span className="w-24 shrink-0 sm:w-36">
                    <span className="block h-2 rounded-full bg-line">
                      <span
                        className="block h-2 rounded-full bg-pine"
                        style={{ width: percent(metricForBar(p) / top) }}
                      />
                    </span>
                    <span className="mt-1 block text-right text-xs text-muted tabular-nums">
                      {sortBy === "ltv"
                        ? `${money(p.downstream_margin)} profit`
                        : sortBy === "margin"
                          ? `${money(p.margin)} / unit`
                          : sortBy === "bridge"
                            ? `${p.cross_persona_links || 0} groups`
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
        <UnifiedNextOfferPanel
          key={`${selected.sku}-${apiUrl}-${storeId}-${authToken}-${reloadKey}`}
          product={selected}
          apiUrl={apiUrl}
          authToken={authToken}
          storeId={storeId}
          onPickSku={pick}
        />
      </div>
      </div>
    </div>
  );
}

function UnifiedNextOfferPanel({ product, apiUrl, authToken, storeId, onPickSku }) {
  const [rec, setRec] = useState(null);
  const [journey, setJourney] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    Promise.all([
      fetch(
        `${apiUrl}/recommend/${encodeURIComponent(product.sku)}?store_id=${encodeURIComponent(storeId)}`,
        { signal: controller.signal, headers }
      ).then((r) => {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }),
      fetch(
        `${apiUrl}/journeys/${encodeURIComponent(product.sku)}?store_id=${encodeURIComponent(storeId)}`,
        { signal: controller.signal, headers }
      ).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([recData, journeyData]) => {
        setRec(recData);
        setJourney(journeyData);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });

    return () => controller.abort();
  }, [apiUrl, authToken, storeId, product.sku]);

  const nextOrders = (rec?.top_next_order_skus || []).filter((n) => n.sku);
  const pairs = (rec?.top_bundles || []).filter((b) => b.sku);
  const paths = journey?.paths || [];

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6" aria-live="polite">
      <p className="text-xs font-medium text-muted">After someone buys</p>
      <h3 className="text-lg font-bold">{product.name}</h3>
      <p className="text-xs text-muted">{product.sku}</p>

      {rec?.reorder_count > 0 && (
        <p className="mt-3 rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
          Reordered {rec.reorder_count} times — typical refill window{" "}
          {Math.round(rec.median_reorder_days || 30)} days.
        </p>
      )}

      {failed && (
        <p className="mt-4 text-sm text-red-800">
          Couldn't load suggestions. Try refreshing the page.
        </p>
      )}

      {!failed && !rec && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
          Loading suggestions...
        </p>
      )}

      {rec && (
        <>
          <div className="mt-5">
            <h4 className="text-sm font-semibold">Offer in the follow-up email</h4>
            {nextOrders.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No follow-up purchases recorded yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line">
                {nextOrders.map((n) => (
                  <li key={n.sku} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                    <button
                      type="button"
                      onClick={() => onPickSku(n.sku)}
                      className="text-left font-medium text-ink hover:text-pine hover:underline"
                    >
                      {n.name}
                    </button>
                    <span className="shrink-0 text-xs font-semibold text-pine tabular-nums">
                      {n.median_days_between
                        ? `Day ${Math.round(n.median_days_between)} · ${n.repeat_transitions}x`
                        : `${n.repeat_transitions}x`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-5">
            <h4 className="text-sm font-semibold">Often bought together</h4>
            {pairs.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No close bundle matches yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line">
                {pairs.map((b) => (
                  <li key={b.sku} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                    <button
                      type="button"
                      onClick={() => onPickSku(b.sku)}
                      className="text-left font-medium text-ink hover:text-pine hover:underline"
                    >
                      {b.name}
                    </button>
                    <span className="shrink-0 text-xs font-semibold text-pine tabular-nums">
                      {percent(b.similarity)} match
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {paths.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <h4 className="text-xs font-semibold text-muted">
                Common 3-order customer journeys ({journey.starters} starter buyers)
              </h4>
              <ul className="mt-2 space-y-1.5 text-xs">
                {paths.slice(0, 4).map((p, idx) => (
                  <li key={idx} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-ink">
                      {p.steps.map((s) => s.name || s.sku).join(" → ")}
                    </span>
                    <span className="shrink-0 font-semibold text-pine tabular-nums">
                      {p.customers} ({percent(p.share)})
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
