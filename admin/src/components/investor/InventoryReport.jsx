import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import ChartFrame from '../ChartFrame';
import PdfButton from '../PdfButton';
import { categoryId, categoryLabel } from '../../utils/categorySales';
import { downloadReportPdf } from '../../utils/reportPdf';
import { num, periodText, useClosingStock, monthsIn, unitOf, unitNoun } from './salesReport';
import { PeriodGestures } from './InvestorBits';

// Sales, reorder level and stock for the stock groups (categories) picked —
// month by month, one bar per group, one inside the other: the reorder level
// (the sum of its item reorder levels, which follow sales and so float month
// to month) is the outer bar and the figure on the right, the stock sits
// inside it, the sales inside the stock. Every bar shares one scale, so
// groups and months can be compared at a glance.
// Stock far above the reorder level, or stock that hasn't sold in months, is
// where inventory can be trimmed.

// Outer to inner — the order of the legend
const PARTS = ['reorder', 'stock', 'sold'];
// Amber, teal and violet: far apart for colour-blind readers too. COLORS is
// the solid shade (legend, figures); FILLS the bar, a gradient that ends in
// that shade, where the figure sits.
const COLORS = { sold: '#6d28d9', reorder: '#f59e0b', stock: '#0f766e' };
const FILLS = {
  reorder: 'linear-gradient(90deg, #fde68a 0%, #fbbf24 60%, #f59e0b 100%)',
  stock: 'linear-gradient(90deg, #2dd4bf 0%, #14b8a6 45%, #0f766e 100%)',
  sold: 'linear-gradient(90deg, #a78bfa 0%, #7c3aed 55%, #6d28d9 100%)'
};
// A thin white ring keeps each bar apart from the one it sits in
const RING = '0 0 0 1.5px rgba(255,255,255,.95)';
const LABELS = { sold: 'Sales', reorder: 'Reorder level', stock: 'Stock' };
const MAX_ROWS = 8;
const DEFAULT_ROWS = 4;

const times = (a, b) => (b > 0 ? `${Math.round((a / b) * 10) / 10}×` : '—');
const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

const readList = (key) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : null;
  } catch {
    return null;
  }
};
const writeList = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered — fine
  }
};

// The width of an element in px, kept up to date. A callback ref: the element
// appears only once the data has loaded, and again when maximised.
const useWidth = () => {
  const observer = useRef(null);
  const [width, setWidth] = useState(0);
  const ref = useCallback((el) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    observer.current = ro;
  }, []);
  return [ref, width];
};


// Room kept after the longest bar for the figures too small to sit inside
const LABEL_ROOM = 76;
// The px a figure needs to sit inside a bar
const textPx = (value) => String(num(value)).length * 7 + 10;

// One group's bar for one month, one inside the other: the reorder level is
// the outer bar, the stock sits inside it and the sales inside the stock.
// Stock above the reorder level runs out past the outer bar. Widths are px of
// the bar column less LABEL_ROOM, so figures written after a bar never run
// into the reorder level column. On a narrow screen (a phone) the bar takes
// the whole column instead, and figures that don't fit go on a line below.
const COMPACT_BELOW = 260;
const NestedBar = ({ parts, scale, width }) => {
  const compact = width < COMPACT_BELOW;
  const room = compact ? Math.max(40, width) : Math.max(40, width - LABEL_ROOM);
  const px = (v) => (v > 0 ? Math.max(2, (v / scale) * room) : 0);
  const reorderPx = px(parts.reorder);
  const stockPx = px(parts.stock);
  const soldPx = px(parts.sold);
  // Sales sit at the start of the stock bar; the stock figure goes in what
  // shows of the stock past the sales
  const soldInside = parts.sold > 0 && soldPx >= textPx(parts.sold);
  const stockInside = parts.stock > 0 && stockPx - Math.max(soldPx, 0) >= textPx(parts.stock);
  const outside = [
    ...(parts.stock > 0 && !stockInside ? [{ k: 'stock', v: parts.stock }] : []),
    ...(parts.sold > 0 && !soldInside ? [{ k: 'sold', v: parts.sold }] : [])
  ];
  const end = Math.max(reorderPx, stockPx, soldPx);
  const figures = outside.map((s, i) => (
    <span key={s.k} style={{ color: COLORS[s.k] }}>
      {i > 0 && <span className="text-slate-300"> · </span>}
      {compact && <span className="font-normal">{LABELS[s.k]} </span>}
      {num(s.v)}
    </span>
  ));
  const bar = (
    <div className={`relative min-w-0 overflow-hidden ${compact ? 'h-7' : 'h-8'}`}>
      {reorderPx > 0 && (
        <div
          className="absolute inset-y-0 left-0 rounded-[4px]"
          style={{ width: reorderPx, background: FILLS.reorder }}
          title={`${LABELS.reorder}: ${num(parts.reorder)}`}
        />
      )}
      {stockPx > 0 && (
        <div
          className="absolute left-0 flex items-center justify-end rounded-[3px] pr-1.5 text-[12px] font-semibold tabular-nums text-white"
          style={{ top: '14%', height: '72%', width: stockPx, background: FILLS.stock, boxShadow: RING }}
          title={`${LABELS.stock}: ${num(parts.stock)}`}
        >
          {stockInside ? num(parts.stock) : ''}
        </div>
      )}
      {soldPx > 0 && (
        <div
          className="absolute left-0 flex items-center justify-end rounded-[3px] pr-1.5 text-[11px] font-semibold tabular-nums text-white"
          style={{ top: '30%', height: '40%', width: soldPx, background: FILLS.sold, boxShadow: RING }}
          title={`${LABELS.sold}: ${num(parts.sold)}`}
        >
          {soldInside ? num(parts.sold) : ''}
        </div>
      )}
      {!compact && outside.length > 0 && (
        <span
          className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] font-semibold tabular-nums"
          style={{ left: end + 6 }}
        >
          {figures}
        </span>
      )}
    </div>
  );
  if (!compact || outside.length === 0) return bar;
  return (
    <div className="min-w-0">
      {bar}
      <p className="mt-0.5 truncate text-[10.5px] font-semibold tabular-nums">{figures}</p>
    </div>
  );
};

const InventoryReport = ({ sales, months, rangeControl = null, onOpen = null, storageKey = 'investor.inventory.rows' }) => {
  const inv = useClosingStock(months, true, 'inventory');
  const data = sales.data;
  const [picked, setPicked] = useState(() => readList(storageKey));
  const [barRef, barWidth] = useWidth();

  // Per category: sold, reorder level and stock for every month of the period
  const rows = useMemo(() => {
    if (!data || !inv) return null;
    const at = new Map(inv.months.map((m, i) => [m.key, i]));
    const invOf = new Map(inv.rows.map((r) => [r.category, r]));
    const salesOf = new Map(data.rows.map((r) => [r.name, r]));
    const names = [...new Set([...data.rows.map((r) => r.name), ...inv.rows.map((r) => r.category)])];
    const pick = (r, field, m) => (r && at.has(m.key) ? r[field]?.[at.get(m.key)] ?? null : null);
    return names
      .map((name) => {
        const r = invOf.get(name);
        return {
          id: categoryId(name),
          raw: name,
          label: categoryLabel(name),
          sold: data.months.map((_, i) => salesOf.get(name)?.monthly[i] ?? 0),
          reorder: data.months.map((m) => pick(r, 'reorder', m)),
          stock: data.months.map((m) => pick(r, 'values', m)),
          stocked: r?.stocked || { items: 0, pieces: 0 },
          idle: r?.idle || { items: 0, pieces: 0 }
        };
      })
      .filter((r) => r.sold.some(Boolean) || r.reorder.some(Boolean) || r.stock.some(Boolean));
  }, [data, inv]);

  if (!data || !inv || !rows) {
    return (
      <div className="srf-card flex h-40 items-center justify-center p-4">
        <div className="h-7 w-7 animate-spin rounded-full border-b-2 border-slate-500" />
      </div>
    );
  }

  // The groups drawn: the investor's pick, else the busiest few
  const bySales = [...rows].sort((a, b) => b.sold.reduce((x, y) => x + y, 0) - a.sold.reduce((x, y) => x + y, 0));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const chosenIds = (picked || bySales.slice(0, DEFAULT_ROWS).map((r) => r.id)).filter((id) => byId.has(id)).slice(0, MAX_ROWS);
  const chosen = chosenIds.map((id) => byId.get(id));
  const rest = bySales.filter((r) => !chosenIds.includes(r.id));
  const save = (ids) => {
    setPicked(ids);
    writeList(storageKey, ids);
  };

  // One shared scale: the longest bar of every month and group drawn
  const partsOf = (r, i) => ({ sold: Math.max(0, r.sold[i] || 0), reorder: r.reorder[i] || 0, stock: r.stock[i] || 0 });
  const longest = (p) => Math.max(p.sold, p.reorder, p.stock);
  const scale = Math.max(1, ...chosen.flatMap((r) => data.months.map((_, i) => longest(partsOf(r, i)))));
  // The bar column's width: the row less its label and total columns
  const barPx = Math.max(60, barWidth);

  // The table: today (the period's last month), worst surplus first
  const last = data.months.length - 1;
  const closed = data.months.map((m, i) => i).filter((i) => data.months[i].key !== inv.live).slice(-3);
  // Per month on 3M, Q and 1Y (a quarter's sales over its 3 months); per day
  // or week on 1W and 1M
  const unit = unitOf(data);
  const monthBased = data.months.every((m) => monthsIn(m));
  const avgLabel = monthBased ? 'Avg monthly sale' : `Avg ${unit === 'day' ? 'daily' : 'weekly'} sale`;
  const avgSpan = monthBased ? closed.reduce((a, i) => a + monthsIn(data.months[i]), 0) : closed.length;
  const avgSold = (r) => (avgSpan ? Math.round(closed.reduce((a, i) => a + r.sold[i], 0) / avgSpan) : 0);
  const table = rows
    .map((r) => {
      const stock = r.stock[last];
      const reorder = r.reorder[last];
      return { ...r, now: { stock, reorder, surplus: stock != null && reorder != null ? stock - reorder : null, avg: avgSold(r) } };
    })
    .sort((a, b) => (b.now.surplus ?? -Infinity) - (a.now.surplus ?? -Infinity));
  const nowLabel = inv.live === data.months[last].key ? 'today' : `end of ${data.months[last].label}`;
  const idleTotal = rows.reduce((a, r) => a + r.idle.pieces, 0);
  const stockedTotal = rows.reduce((a, r) => a + r.stocked.pieces, 0);
  const setPickedRow = (id) => {
    if (!chosenIds.includes(id)) save([id, ...chosenIds].slice(0, MAX_ROWS));
  };

  const title = 'Sales · reorder level · stock';
  const subtitle = `Each ${unitNoun(unit)}, a bar per stock group: the reorder level (sum of its item reorder levels), with the stock at its close inside it and the sales inside the stock${monthBased ? '' : ' — stock is known at month ends and today only'}`;
  const details = [
    `Period: ${periodText(months)}`,
    'Sales: billed pieces less returns. Reorder level: the sum of the items’ reorder levels, which follow sales. Stock: at each month end; this month, today.'
  ];
  const head = [['Category', `Stock ${nowLabel}`, `Reorder level ${nowLabel}`, 'Above reorder level', 'Stock ÷ reorder', avgLabel, `Not sold in ${inv.idleDays} days`]];
  const bodyRow = (r) => [
    r.label,
    r.now.stock == null ? '-' : num(r.now.stock),
    r.now.reorder == null ? '-' : num(r.now.reorder),
    r.now.surplus == null ? '-' : num(r.now.surplus),
    r.now.stock == null || !r.now.reorder ? '-' : times(r.now.stock, r.now.reorder),
    num(r.now.avg),
    r.idle.items ? `${num(r.idle.pieces)} pcs in ${r.idle.items} items (${pct(r.idle.pieces, r.stocked.pieces)})` : '-'
  ];

  return (
    <>
      <ChartFrame
        title={title}
        subtitle={subtitle}
        expandedActions={rangeControl}
        pdfDetails={details}
        pdfTables={() => [{
          head: [[unitNoun(unit).replace(/^./, (c) => c.toUpperCase()), 'Category', 'Reorder level', 'Stock', 'Sales', 'Stock ÷ reorder']],
          body: data.months.flatMap((m, i) =>
            chosen.map((r) => [
              m.label,
              r.label,
              r.reorder[i] == null ? '-' : num(r.reorder[i]),
              r.stock[i] == null ? '-' : num(r.stock[i]),
              num(r.sold[i]),
              r.stock[i] == null || !r.reorder[i] ? '-' : times(r.stock[i], r.reorder[i])
            ])
          )
        }]}
      >
        {(expanded) => (
          <>
            {/* The groups drawn — add or take away */}
            <div className="flex flex-wrap items-center gap-1.5">
              {chosen.map((r) => (
                <span key={r.id} className="inline-flex items-center rounded-full border border-slate-200 bg-white py-1 pl-2.5 pr-1 text-xs font-medium text-slate-700">
                  {r.label}
                  <button
                    type="button"
                    data-pdf-ignore=""
                    onClick={() => save(chosenIds.filter((id) => id !== r.id))}
                    className="ml-1 rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    aria-label={`Remove ${r.label}`}
                    title="Remove"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {rest.length > 0 && (
                <label
                  data-pdf-ignore=""
                  className={`relative inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs font-medium ${
                    chosen.length >= MAX_ROWS ? 'border-slate-200 text-slate-300' : 'border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-700'
                  }`}
                  title={chosen.length >= MAX_ROWS ? `Up to ${MAX_ROWS} groups at a time — remove one first` : 'Add a stock group'}
                >
                  <Plus className="h-3 w-3" />
                  Add category
                  <select
                    value=""
                    disabled={chosen.length >= MAX_ROWS}
                    onChange={(e) => e.target.value && save([...chosenIds, e.target.value])}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                    aria-label="Add a stock group"
                  >
                    <option value="">Add category…</option>
                    {rest.map((r) => (
                      <option key={r.id} value={r.id}>{r.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* Legend */}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-600">
              {PARTS.map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: FILLS[k] }} />
                  {LABELS[k]}
                </span>
              ))}
            </div>

            {chosen.length === 0 ? (
              <p className="py-12 text-center text-[13px] text-slate-400">Add a category to draw its bars.</p>
            ) : (
              <PeriodGestures className={expanded ? 'mt-3 min-h-0 flex-1 overflow-y-auto' : 'mt-3'}>
                {/* Column heads; the middle one measures the bar width */}
                <div className="grid grid-cols-[minmax(56px,110px)_1fr_auto] items-end gap-x-2 border-b border-slate-200 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Category</span>
                  <span ref={barRef} />
                  <span className="w-[52px] text-right leading-tight">Reorder level</span>
                </div>
                {data.months.map((m, i) => (
                  <div key={m.key} className="border-b border-slate-100 py-2 last:border-b-0">
                    <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {m.label}
                      {m.key === inv.live && <span className="font-normal normal-case tracking-normal text-slate-400"> · sales so far, stock today</span>}
                    </p>
                    <div className="space-y-1.5">
                      {chosen.map((r) => {
                        const p = partsOf(r, i);
                        return (
                          <div
                            key={r.id}
                            className="grid grid-cols-[minmax(56px,110px)_1fr_auto] items-center gap-x-2"
                            title={`${r.label}, ${m.label} — sales ${num(r.sold[i])} · reorder level ${r.reorder[i] == null ? '—' : num(r.reorder[i])} · stock ${r.stock[i] == null ? '—' : num(r.stock[i])}`}
                          >
                            <span className="truncate text-right text-[12px] font-medium text-slate-700">{r.label}</span>
                            <NestedBar parts={p} scale={scale} width={barPx} />
                            <span className="w-[52px] text-right text-[12px] font-bold tabular-nums text-slate-900">
                              {r.reorder[i] == null ? '—' : num(r.reorder[i])}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </PeriodGestures>
            )}
          </>
        )}
      </ChartFrame>

      <div className="srf-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">Where the stock sits — {nowLabel}</h3>
            <p className="text-[11px] text-slate-400">
              Furthest above the reorder level first · {num(idleTotal)} of {num(stockedTotal)} pieces in stock (
              {pct(idleTotal, stockedTotal)}) haven&rsquo;t sold once in {inv.idleDays} days
            </p>
          </div>
          <PdfButton
            onExport={() =>
              downloadReportPdf({
                title: `Where the stock sits — ${nowLabel}`,
                subtitle: 'Stock against the reorder level and sales, per stock group',
                details,
                tables: [{ head, body: table.map(bodyRow) }]
              })
            }
          />
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-max text-left text-[12px]">
            <thead>
              <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="sticky left-0 z-10 bg-slate-50 px-4 py-2 sm:px-5">Category</th>
                <th className="px-3 py-2 text-right">Stock</th>
                <th className="px-3 py-2 text-right">Reorder level</th>
                <th className="px-3 py-2 text-right" title="Stock minus the reorder level — positive is more than the reorder rules call for">
                  Above reorder
                </th>
                <th className="px-3 py-2 text-right">Stock ÷ reorder</th>
                <th className="px-3 py-2 text-right" title={`Average over the last ${closed.length} closed ${unitNoun(unit)}(s) of the period`}>
                  {avgLabel}
                </th>
                <th className="px-4 py-2 text-right sm:px-5">Not sold in {inv.idleDays} days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setPickedRow(r.id)}
                  className={`group cursor-pointer hover:bg-slate-50/80 ${chosenIds.includes(r.id) ? 'bg-indigo-50/40' : ''}`}
                  title={chosenIds.includes(r.id) ? 'Drawn in the chart above' : 'Add this group to the chart above'}
                >
                  <td className="sticky left-0 z-10 bg-white px-4 py-2 group-hover:bg-slate-50 sm:px-5">
                    <span className="flex items-center gap-2">
                      <span className={`max-w-[220px] truncate font-medium ${r.raw === '' ? 'italic text-slate-500' : 'text-slate-800'}`}>
                        {r.label}
                      </span>
                      {onOpen && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpen(r);
                          }}
                          className="text-slate-300 hover:text-slate-600"
                          aria-label={`Open ${r.label}`}
                          title={`Open ${r.label}`}
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-800">{r.now.stock == null ? '—' : num(r.now.stock)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{r.now.reorder == null ? '—' : num(r.now.reorder)}</td>
                  <td
                    className={`px-3 py-2 text-right font-semibold tabular-nums ${
                      r.now.surplus == null ? 'text-slate-300' : r.now.surplus > 0 ? 'text-rose-600' : 'text-amber-600'
                    }`}
                    title={r.now.surplus == null ? '' : r.now.surplus > 0 ? 'More stock than the reorder level' : 'Below the reorder level'}
                  >
                    {r.now.surplus == null ? '—' : `${r.now.surplus > 0 ? '+' : ''}${num(r.now.surplus)}`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                    {r.now.stock == null || !r.now.reorder ? '—' : times(r.now.stock, r.now.reorder)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{num(r.now.avg)}</td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {r.idle.items ? (
                      <span className={r.idle.pieces / Math.max(1, r.stocked.pieces) >= 0.25 ? 'font-semibold text-rose-600' : 'text-slate-700'}>
                        {num(r.idle.pieces)} pcs · {r.idle.items} item{r.idle.items === 1 ? '' : 's'}
                        <span className="font-normal text-slate-400"> ({pct(r.idle.pieces, r.stocked.pieces)})</span>
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};

export default InventoryReport;
