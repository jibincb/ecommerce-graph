import { useState } from "react";
import Empty from "../components/Empty";
import PageHeader from "../components/PageHeader";
import { money, percent } from "../utils/format";

export default function RefillsPage({ items }) {
  const [organicOnly, setOrganicOnly] = useState(false);

  if (items.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Refills & Repeat Timing"
          purpose="Shows which products customers run out of and reorder on their own, and the exact day they typically come back."
          action="Set up timed refill reminder emails or Subscribe & Save offers 3–5 days before the typical reorder day."
        />
        <Empty>No same-product repeat reorders recorded yet.</Empty>
      </div>
    );
  }

  const shown = organicOnly
    ? items.filter((item) => (item.organic_reorder_count ?? item.reorder_count ?? 0) > 0)
    : items;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Refills & Repeat Timing"
        purpose="Shows which products customers run out of and reorder on their own, and the exact day they typically come back."
        action="Turn on 'Organic reorders only' to find products people manually reorder—those are your best Subscribe & Save candidates."
      />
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
                <th className="px-4 py-3">Typical refill timing</th>
                <th className="px-4 py-3">Profit / unit</th>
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
                  ? item.organic_median_reorder_days ||
                    item.median_reorder_days ||
                    item.avg_reorder_days ||
                    30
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
    </div>
  );
}
