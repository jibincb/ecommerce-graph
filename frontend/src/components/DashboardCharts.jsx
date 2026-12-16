import { useState } from "react";
import { money, percent } from "../utils/format";

export function ProductMatrixChart({ skus, onInspectProduct }) {
  const [hovered, setHovered] = useState(null);
  const plotted = (skus || []).slice(0, 18);
  if (plotted.length < 2) return null;

  const maxRepeat = Math.max(...plotted.map((p) => p.first_order_repeat_rate || 0), 0.35);
  const maxProfit = Math.max(...plotted.map((p) => p.downstream_margin || 0), 50);

  const avgRepeat =
    plotted.reduce((sum, p) => sum + (p.first_order_repeat_rate || 0), 0) / plotted.length;
  const avgProfit =
    plotted.reduce((sum, p) => sum + (p.downstream_margin || 0), 0) / plotted.length;

  const W = 520;
  const H = 260;
  const pad = { top: 24, right: 24, bottom: 36, left: 54 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const xPos = (rate) => pad.left + (Math.min(rate, maxRepeat) / maxRepeat) * plotW;
  const yPos = (profit) => pad.top + plotH - (Math.min(profit, maxProfit) / maxProfit) * plotH;

  const midX = xPos(avgRepeat);
  const midY = yPos(avgProfit);

  const active = hovered || plotted[0];

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">Product performance map</h3>
          <p className="mt-0.5 text-xs text-muted">
            Top-right products drive both high repeat rates and high follow-on profit. Click any dot to inspect.
          </p>
        </div>
        {active && (
          <span className="rounded-lg bg-page px-2.5 py-1 text-xs font-medium text-ink">
            <strong>{active.name}</strong> · {percent(active.first_order_repeat_rate)} repeat ·{" "}
            {money(active.downstream_margin)} profit
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-3 w-full rounded-xl border border-line bg-page/60"
        role="img"
        aria-label="Scatter chart comparing product repeat rate and follow-on profit"
      >
        {/* Quadrant dividers */}
        <line
          x1={midX}
          y1={pad.top}
          x2={midX}
          y2={H - pad.bottom}
          stroke="#dde4e0"
          strokeDasharray="4 4"
        />
        <line
          x1={pad.left}
          y1={midY}
          x2={W - pad.right}
          y2={midY}
          stroke="#dde4e0"
          strokeDasharray="4 4"
        />

        {/* Quadrant labels */}
        <text x={W - pad.right - 6} y={pad.top + 13} textAnchor="end" fill="#174634" fontSize="10" fontWeight="600">
          Scale ads here
        </text>
        <text x={pad.left + 6} y={pad.top + 13} textAnchor="start" fill="#855309" fontSize="10" fontWeight="600">
          High profit, fix follow-up
        </text>
        <text x={W - pad.right - 6} y={H - pad.bottom - 6} textAnchor="end" fill="#1f5c45" fontSize="10" fontWeight="600">
          Hidden gems (high repeat)
        </text>
        <text x={pad.left + 6} y={H - pad.bottom - 6} textAnchor="start" fill="#5b6963" fontSize="10">
          Low repeat &amp; profit
        </text>

        {/* Axes */}
        <line x1={pad.left} y1={H - pad.bottom} x2={W - pad.right} y2={H - pad.bottom} stroke="#c8d3ce" />
        <line x1={pad.left} y1={pad.top} x2={pad.left} y2={H - pad.bottom} stroke="#c8d3ce" />

        {/* Axis labels */}
        <text x={pad.left + plotW / 2} y={H - 8} textAnchor="middle" fill="#5b6963" fontSize="10.5">
          % of first-time buyers who buy again →
        </text>
        <text
          x={15}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fill="#5b6963"
          fontSize="10.5"
          transform={`rotate(-90 15 ${pad.top + plotH / 2})`}
        >
          Follow-on profit →
        </text>

        {/* Dots */}
        {plotted.map((p) => {
          const cx = xPos(p.first_order_repeat_rate || 0);
          const cy = yPos(p.downstream_margin || 0);
          const isTopRight =
            (p.first_order_repeat_rate || 0) >= avgRepeat &&
            (p.downstream_margin || 0) >= avgProfit;
          const isHovered = hovered?.sku === p.sku;
          const fill = p.toxic_warning
            ? "#b91c1c"
            : isTopRight
              ? "#1f5c45"
              : "#855309";
          return (
            <g
              key={p.sku}
              onMouseEnter={() => setHovered(p)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onInspectProduct?.(p.sku)}
              style={{ cursor: "pointer" }}
            >
              <circle
                cx={cx}
                cy={cy}
                r={isHovered ? 8 : 5.5}
                fill={fill}
                fillOpacity={isHovered ? 1 : 0.82}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            </g>
          );
        })}
      </svg>

      <div className="mt-2.5 flex flex-wrap gap-3 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-pine" /> Scale ads here
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-gold" /> Needs follow-up / volume
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-700" /> High return warning
        </span>
      </div>
    </section>
  );
}

export function TopProductsBarChart({ skus, onInspectProduct }) {
  const top5 = [...(skus || [])]
    .sort((a, b) => (b.downstream_margin || 0) - (a.downstream_margin || 0))
    .slice(0, 5);

  if (top5.length === 0) return null;
  const maxVal = Math.max(...top5.map((p) => p.downstream_margin || 0), 1);

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-white p-5">
      <h3 className="text-sm font-bold text-ink">Top 5 products by follow-on profit</h3>
      <p className="mt-0.5 text-xs text-muted">
        Total profit earned from later orders after a customer starts with each product.
      </p>

      <ul className="mt-4 space-y-3">
        {top5.map((p) => {
          const val = p.downstream_margin || 0;
          const widthPct = Math.max(4, Math.round((val / maxVal) * 100));
          return (
            <li key={p.sku}>
              <button
                type="button"
                onClick={() => onInspectProduct?.(p.sku)}
                className="group w-full text-left"
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-ink group-hover:text-pine">
                    {p.name}
                  </span>
                  <span className="shrink-0 font-semibold text-pine tabular-nums">
                    {money(val)}
                  </span>
                </div>
                <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-page">
                  <div
                    className="h-full rounded-full bg-pine transition-all group-hover:bg-pine-dark"
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
                <div className="mt-0.5 flex justify-between text-[11px] text-muted">
                  <span>{percent(p.first_order_repeat_rate)} buy again</span>
                  <span>{p.repeat_transitions_triggered} repeat orders</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function CustomerLoyaltyDonut({ segments }) {
  const summary = segments?.summary || {};
  const vips = summary.vip_repeat_count || 0;
  const repeat = summary.repeat_count || 0;
  const oneTime = summary.one_and_done_count || 0;
  const total = vips + repeat + oneTime;

  if (total === 0) return null;

  const r = 52;
  const c = 2 * Math.PI * r;
  const slices = [
    { label: "VIPs (3+ orders)", count: vips, color: "#1f5c45" },
    { label: "Repeat (2 orders)", count: repeat, color: "#68a38b" },
    { label: "1-time buyers", count: oneTime, color: "#e6b86a" },
  ];

  let offset = 0;
  const repeatPct = (vips + repeat) / total;

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-white p-5">
      <h3 className="text-sm font-bold text-ink">Customer loyalty split</h3>
      <p className="mt-0.5 text-xs text-muted">
        How many shoppers stop after 1 order vs. coming back to become repeat VIPs.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-6">
        <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0" role="img" aria-label="Customer loyalty breakdown">
          <circle cx="70" cy="70" r={r} fill="none" stroke="#f4f6f5" strokeWidth="18" />
          {slices.map((s) => {
            const frac = s.count / total;
            const dash = frac * c;
            const currentOffset = offset;
            offset += dash;
            if (s.count === 0) return null;
            return (
              <circle
                key={s.label}
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth="18"
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-currentOffset}
                transform="rotate(-90 70 70)"
              />
            );
          })}
          <text x="70" y="67" textAnchor="middle" fill="#17211d" fontSize="18" fontWeight="700">
            {percent(repeatPct)}
          </text>
          <text x="70" y="83" textAnchor="middle" fill="#5b6963" fontSize="9.5">
            repeat rate
          </text>
        </svg>

        <ul className="min-w-0 flex-1 space-y-2.5 text-xs">
          {slices.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 font-medium text-ink">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                {s.label}
              </span>
              <span className="font-semibold text-ink tabular-nums">
                {s.count} <span className="font-normal text-muted">({percent(s.count / total)})</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function DiscountRepeatChart({ discountImpact }) {
  if (!discountImpact || discountImpact.length === 0) return null;

  return (
    <section className="flex flex-col rounded-2xl border border-line bg-white p-5">
      <h3 className="text-sm font-bold text-ink">Full price vs. discount repeat rate</h3>
      <p className="mt-0.5 text-xs text-muted">
        Compare whether promo shoppers actually come back or churn after a single discount.
      </p>

      <ul className="mt-4 space-y-3.5">
        {discountImpact.map((d) => {
          const repWidth = Math.max(4, Math.round((d.repeat_rate || 0) * 100));
          const vipWidth = Math.max(0, Math.round((d.vip_rate || 0) * 100));
          return (
            <li key={d.tier}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold text-ink">{d.tier}</span>
                <span className="text-muted tabular-nums">
                  {percent(d.repeat_rate)} repeat · {money(d.avg_ltv)} avg spend
                </span>
              </div>
              <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-page">
                <div
                  className="relative h-full rounded-full bg-mint"
                  style={{ width: `${repWidth}%` }}
                >
                  <div
                    className="h-full rounded-full bg-pine"
                    style={{ width: `${repWidth > 0 ? Math.round((vipWidth / repWidth) * 100) : 0}%` }}
                  />
                </div>
              </div>
              <div className="mt-0.5 flex justify-between text-[11px] text-muted">
                <span>{d.customers} buyers</span>
                <span>{percent(d.vip_rate)} became 3+ order VIPs</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
