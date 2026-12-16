import { useState } from "react";
import Empty from "../components/Empty";
import PageHeader from "../components/PageHeader";
import { money, percent } from "../utils/format";

export default function BundlesPage({ bundles, kits, upgrades }) {
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const isHidden = (b) => b.insight_type === "hidden_cross_order_bundle";
  const shown = hiddenOnly ? bundles.filter(isHidden) : bundles;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Bundles, Routine Kits & Upgrades"
        purpose="Finds products that your customers already buy together (or across separate orders) so you can lift average order size without hurting profit."
        action="Create Shopify bundles for 'Missed opportunity' pairs and feature 3-step kits on your product pages."
      />
      {upgrades.length > 0 && (
        <section>
          <h2 className="text-base font-bold">Starter → Full-Size Upgrades</h2>
          <p className="mt-1 mb-4 text-sm text-muted">
            Lower-priced entry items that lead buyers to upgrade to higher-ticket products on later orders.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-page text-xs font-semibold text-muted">
                <tr>
                  <th className="px-4 py-3">Starter product</th>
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
            Full multi-step routines built from your buyer groups with 15% bundle pricing and net margin checks.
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
                    <dd className="text-sm font-semibold text-muted line-through tabular-nums">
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
                    <dt className="text-xs text-muted">Net profit</dt>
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
            <h2 className="text-base font-bold">2-Product Bundles</h2>
            <p className="mt-1 max-w-xl text-sm text-muted">
              "Missed opportunity" pairs are bought by the same customers across separate orders — bundle them together at 12% off.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={hiddenOnly}
              onChange={(e) => setHiddenOnly(e.target.checked)}
              className="h-4 w-4 accent-pine"
            />
            Missed opportunities only ({bundles.filter(isHidden).length})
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
                    <dt className="text-xs text-muted">Profit</dt>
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
