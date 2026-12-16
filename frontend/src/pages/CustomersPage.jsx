import { Download } from "lucide-react";
import { openWithAuth } from "../api/client";
import Empty from "../components/Empty";
import PageHeader from "../components/PageHeader";
import { money, percent } from "../utils/format";

const SEGMENT_LABELS = {
  vip_repeat: "VIP (3+ orders)",
  repeat: "Repeat (2 orders)",
  one_and_done: "1-time buyer",
};

function labelBuyerGroup(group, index) {
  const counts = {};
  for (const prod of group.products || []) {
    const cat = (prod.category || "").trim();
    if (cat && cat.toLowerCase() !== "general") {
      counts[cat] = (counts[cat] || 0) + 1;
    }
  }
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 1) return `${ranked[0][0]} Shoppers`;
  if (ranked.length >= 2) {
    if (ranked[0][1] >= ranked[1][1] * 2) return `${ranked[0][0]} Routine Buyers`;
    return `${ranked[0][0]} & ${ranked[1][0]} Buyers`;
  }
  return `Shopper Group ${index + 1}`;
}

export default function CustomersPage({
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

  const meaningfulGroups = (personas || []).filter((g) => (g.products || []).length >= 2);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Customers, Promos & Shopper Groups"
        purpose="Explains who your best buyers are, whether discounts bring loyal customers or one-time bargain hunters, and who is overdue for a win-back email."
        action="Export any Shopper Group for targeted Meta Lookalike ads, or export overdue buyers on Campaigns & Exports."
      />
      {recentCohort.orders > 0 && (
        <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Recent vs. previous period</h2>
              <p className="text-xs text-muted">
                {recentCohort.start_date} – {recentCohort.end_date} vs prior {windowDays} days ({priorCohort.start_date} – {priorCohort.end_date})
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-muted">
              Period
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
              ["Average order", money(recentCohort.aov), `${Math.round((deltas.aov_pct || 0) * 100)}% vs prior`],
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
          ["Total customers", summary.total_customers ?? 0, `${money(summary.avg_ltv)} avg total spend`],
          [
            "VIPs (3+ orders)",
            summary.vip_repeat_count ?? 0,
            `${summary.repeat_count ?? 0} two-order buyers`,
          ],
          ["1-time buyers", summary.one_and_done_count ?? 0, "Target with a follow-up offer"],
          [
            "Overdue buyers",
            summary.high_churn_count ?? 0,
            `${summary.medium_churn_count ?? 0} nearing refill window`,
          ],
        ].map(([label, val, sub]) => (
          <div key={label} className="rounded-2xl border border-line bg-white p-5">
            <p className="text-xs font-medium text-muted">{label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{val}</p>
            <p className="mt-1 text-xs text-muted">{sub}</p>
          </div>
        ))}
      </section>

      {discountImpact.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Discount vs. full-price repeat quality</h2>
          <p className="mb-4 text-sm text-muted">
            See whether promo-code buyers come back at full price or stop after one discounted order.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Offer tier</th>
                  <th className="px-4 py-3">Buyers</th>
                  <th className="px-4 py-3">Repeat rate</th>
                  <th className="px-4 py-3">VIP rate</th>
                  <th className="px-4 py-3">Avg profit</th>
                  <th className="px-4 py-3 text-right">Avg total spend</th>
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

      {channels.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Channel performance</h2>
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
                  <th className="px-4 py-3 text-right">Avg total spend</th>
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

      {meaningfulGroups.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Shopper groups (product routines)</h2>
          <p className="mb-4 text-sm text-muted">
            Products that naturally attract the same type of customer. Use these groups to build dedicated collection pages, 3-step kits, or targeted Meta Lookalike audiences.
          </p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {meaningfulGroups.map((p, i) => {
              const groupTitle = labelBuyerGroup(p, i);
              return (
                <li
                  key={p.persona_id}
                  className="flex flex-col rounded-2xl border border-line bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-ink">{groupTitle}</h3>
                      <p className="text-xs text-muted">
                        {p.customer_count ?? 0} buyers · {p.vip_count ?? 0} VIPs ·{" "}
                        {money(p.avg_customer_ltv || p.avg_sku_price)} avg spend
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportPersonaAudience(p.persona_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:border-pine"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export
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
                  <p className="mt-auto border-t border-line pt-3 text-[11px] text-pine-dark">
                    <strong>How to use:</strong> Export as a Meta Lookalike seed or feature these items together in one collection.
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {futureVips.length > 0 && (
        <section>
          <h2 className="mb-1 text-base font-bold">Likely repeat buyers</h2>
          <p className="mb-4 text-sm text-muted">
            1-time buyers whose first purchase and channel match your best 3+ order VIPs.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">1st product</th>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3">Spend</th>
                  <th className="px-4 py-3 text-right">VIP match</th>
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
          <h2 className="mb-1 text-base font-bold">Overdue customers</h2>
          <p className="mb-4 text-sm text-muted">
            Buyers who are past their usual reorder window and ready for a win-back email.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Orders</th>
                  <th className="px-4 py-3">Total spend</th>
                  <th className="px-4 py-3">Days since last order</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {atRisk.map((c) => (
                  <tr key={c.customer_id}>
                    <td className="px-4 py-3 font-semibold">{c.customer_id}</td>
                    <td className="px-4 py-3 text-muted">
                      {SEGMENT_LABELS[c.segment] || c.segment}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{c.order_count}</td>
                    <td className="px-4 py-3 tabular-nums">{money(c.total_spend)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {c.days_since_last_order}d (typical {Math.round(c.expected_reorder_days)}d)
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          c.churn_risk === "high"
                            ? "bg-gold-soft text-gold"
                            : "bg-mint text-pine-dark"
                        }`}
                      >
                        {c.churn_risk === "high" ? "Overdue" : "Due soon"}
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
