import { AlertCircle, ArrowRight, FileText } from "lucide-react";
import { openWithAuth } from "../api/client";
import {
  CustomerLoyaltyDonut,
  DiscountRepeatChart,
  ProductMatrixChart,
  TopProductsBarChart,
} from "../components/DashboardCharts";
import PageHeader from "../components/PageHeader";
import { money, percent } from "../utils/format";

const ALERT_TAB_MAP = {
  products: "products",
  bundles: "bundles",
  refills: "refills",
  customers: "customers",
  operations: "exports",
  exports: "exports",
};

export default function DashboardPage({
  skus,
  opportunity,
  segments,
  discountImpact,
  alerts,
  apiUrl,
  authToken,
  storeId,
  onNavigate,
  onInspectProduct,
}) {
  const topProduct = skus[0];
  const summary = segments?.summary || {};
  const totalCustomers = summary.total_customers || 0;
  const repeatCustomers = (summary.vip_repeat_count || 0) + (summary.repeat_count || 0);
  const repeatShare = totalCustomers > 0 ? repeatCustomers / totalCustomers : 0;

  const attentionCount =
    (opportunity?.toxic_skus || 0) +
    (opportunity?.out_of_stock_skus || 0) +
    (opportunity?.low_runway_skus || 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Dashboard"
        purpose="A quick visual health check of which products create loyal repeat customers, where profit comes from, and what needs fixing today."
        action="Click any chart item or priority alert below to jump straight to the fix."
      />

      <section className="rounded-2xl bg-pine px-6 py-7 text-white sm:px-8">
        <p className="text-sm text-white/80">Best first product to advertise to new buyers</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
          {topProduct.name}
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-white/85">
          Triggers {topProduct.repeat_transitions_triggered} repeat purchases
          {topProduct.first_order_repeat_rate > 0 &&
            ` (${percent(topProduct.first_order_repeat_rate)} of first-time buyers come back)`}
          {(topProduct.smoothed_avg_ltv ?? topProduct.avg_first_buyer_ltv) > 0 &&
            ` with ${money(topProduct.smoothed_avg_ltv ?? topProduct.avg_first_buyer_ltv)} average total spend`}
          {topProduct.avg_days_to_repeat
            ? ` — typically within ${Math.round(topProduct.avg_days_to_repeat)} days.`
            : "."}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onInspectProduct(topProduct.sku)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-pine-dark hover:bg-mint"
          >
            See follow-up offers
            <ArrowRight className="h-4 w-4" />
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
            Printable audit report
          </button>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-line bg-white p-5">
          <p className="text-xs font-medium text-muted">Estimated revenue upside</p>
          <p className="mt-1 text-2xl font-bold text-pine tabular-nums">
            +{money(opportunity?.total_opportunity || 0)}
          </p>
          <p className="mt-1 text-xs text-muted">
            {opportunity?.missed_bundles || 0} bundle ideas + overdue buyer win-backs
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5">
          <p className="text-xs font-medium text-muted">Repeat customer rate</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{percent(repeatShare)}</p>
          <p className="mt-1 text-xs text-muted">
            {summary.vip_repeat_count || 0} VIPs (3+ orders) · {summary.repeat_count || 0} 2-order buyers
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5">
          <p className="text-xs font-medium text-muted">Products needing attention</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{attentionCount}</p>
          <p className="mt-1 text-xs text-muted">
            {opportunity?.toxic_skus || 0} high-return · {opportunity?.out_of_stock_skus || 0} out of stock
            {(opportunity?.low_runway_skus || 0) > 0 && ` · ${opportunity.low_runway_skus} low stock`}
          </p>
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <ProductMatrixChart skus={skus} onInspectProduct={onInspectProduct} />
        <TopProductsBarChart skus={skus} onInspectProduct={onInspectProduct} />
        <CustomerLoyaltyDonut segments={segments} />
        <DiscountRepeatChart discountImpact={discountImpact} />
      </section>

      {alerts.length > 0 && (
        <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-ink">
              <AlertCircle className="h-4 w-4 text-gold" />
              Priority actions ({alerts.length})
            </h3>
            <span className="text-xs text-muted">Select an item to review</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {alerts.slice(0, 4).map((al) => (
              <button
                key={al.id}
                type="button"
                onClick={() => onNavigate(ALERT_TAB_MAP[al.tab] || "products")}
                className={`rounded-xl border px-4 py-3 text-left transition hover:border-pine ${
                  al.severity === "high"
                    ? "border-gold/40 bg-gold-soft/40"
                    : "border-line bg-page"
                }`}
              >
                <span className="block text-sm font-semibold text-ink">{al.title}</span>
                <span className="mt-0.5 block text-xs text-muted">{al.detail}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
