import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { ArrowRight, CalendarDays, ChevronDown, FileSpreadsheet, Search, X } from 'lucide-react';
import api from '../utils/api';
import { useLiveTick } from '../utils/live';
import { categoryLabel } from '../utils/categorySales';

// Stock on a date — every item's closing stock as a day ended, like Tally's
// stock on a date, set against another day. A change that the orders in
// between don't account for points at a mistake: in an order, a bill, a
// delivery, a return or a stock edit. Click an item to see those orders.

const PAGE = 50;
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
const signed = (n) => (n == null ? '—' : n > 0 ? `+${num(n)}` : num(n));
const changeTone = (n) => (n > 0 ? 'text-emerald-700' : n < 0 ? 'text-rose-600' : 'text-slate-400');
const dayText = (d) =>
  d ? new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const timeText = (t) =>
  t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const TYPE_TEXT = { 'sell order': 'Sale', 'purchase order': 'Purchase', 'return order': 'Return' };

// The orders behind one item's change between the two days
const Movements = ({ item, from, to }) => {
  const tick = useLiveTick();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    api
      .get('/closing-stock/daily/movements', { params: { item: item.id, from, to } })
      .then((res) => {
        if (stale) return;
        setError(res.data.success ? '' : res.data.message);
        if (res.data.success) setData(res.data.data);
      })
      .catch((e) => !stale && setError(e.response?.data?.message || 'Could not load the orders'));
    return () => {
      stale = true;
    };
  }, [item.id, from, to, tick]);

  if (error) return <p className="text-[12px] text-rose-600">{error}</p>;
  if (!data) return <p className="text-[12px] text-slate-400">Loading orders…</p>;
  const unexplained = (item.change ?? 0) - data.net;
  return (
    <div className="space-y-2">
      {data.orders.length === 0 ? (
        <p className="text-[12px] text-slate-500">No orders with this item between these days.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-max text-left text-[12px]">
            <thead>
              <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-3 py-1.5">Order</th>
                <th className="px-3 py-1.5">Party</th>
                <th className="px-3 py-1.5">Status</th>
                <th className="px-3 py-1.5 text-right">Qty</th>
                <th className="px-3 py-1.5 text-right">Stock</th>
                <th className="px-3 py-1.5">What happened</th>
                <th className="px-3 py-1.5">Placed · last change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.orders.map((o) => (
                <tr key={`${o.id}-${o.quantity}`}>
                  <td className="px-3 py-1.5 font-medium text-slate-700">
                    {TYPE_TEXT[o.type] || o.type}
                    <span className="ml-1 font-mono text-[10.5px] text-slate-400">
                      {o.billNumber ? `Bill ${o.billNumber}` : `#${o.id.slice(-6)}`}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-slate-600">{o.party || '—'}</td>
                  <td className="px-3 py-1.5 capitalize text-slate-600">{o.status.replace('_', ' ')}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{num(o.quantity)}</td>
                  <td className={`px-3 py-1.5 text-right font-semibold tabular-nums ${changeTone(o.effect)}`}>
                    {o.effect ? signed(o.effect) : '0'}
                  </td>
                  <td className="px-3 py-1.5 text-slate-500">{o.note}</td>
                  <td className="px-3 py-1.5 text-slate-400">
                    {timeText(o.createdAt)}
                    {o.updatedAt !== o.createdAt && <> · {timeText(o.updatedAt)}</>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[12px] text-slate-600">
        Stock changed <b className={changeTone(item.change)}>{signed(item.change)}</b>; these orders account for{' '}
        <b className={changeTone(data.net)}>{signed(data.net)}</b>.{' '}
        {unexplained === 0 ? (
          <span className="font-semibold text-emerald-700">It adds up.</span>
        ) : (
          <span className="font-semibold text-amber-700">
            {signed(unexplained)} not from orders — a stock edit, an Excel import, the damaged list, or a mistake.
          </span>
        )}
      </p>
    </div>
  );
};

const DailyStock = () => {
  const tick = useLiveTick();
  const loadedFor = useRef(null); // the days on screen
  const [date, setDate] = useState('');
  const [compare, setCompare] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(null);
  const [changedOnly, setChangedOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let stale = false;
    const params = {};
    if (date) params.date = date;
    if (compare) params.compare = compare;
    const wanted = JSON.stringify(params);
    api
      .get('/closing-stock/daily', { params })
      .then((res) => {
        if (stale) return;
        if (res.data.success) {
          loadedFor.current = wanted;
          setData(res.data.data);
          setError(null);
        } else setError({ message: res.data.message });
      })
      .catch((e) => {
        // A live reload that fails leaves the figures already shown
        if (stale || (tick && loadedFor.current === wanted)) return;
        setError({ message: e.response?.data?.message || 'Could not load the daily stock', dates: e.response?.data?.dates });
      });
    return () => {
      stale = true;
    };
  }, [date, compare, attempt, tick]);

  // A new filter or day starts the list again at the top, all rows closed
  const filterKey = JSON.stringify([search, category, changedOnly, date, compare]);
  const [lastFilter, setLastFilter] = useState(filterKey);
  if (lastFilter !== filterKey) {
    setLastFilter(filterKey);
    setPage(1);
    setOpen(null);
  }

  const shownDate = data?.date || date;
  const comparing = !!data?.compare;
  const dates = data?.dates || error?.dates || [];
  const earliest = dates.length ? dates[dates.length - 1] : undefined;
  const today = data?.today;

  const listed = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items
      .filter((i) => category === null || i.category === category)
      .filter((i) => !q || i.name.toLowerCase().includes(q))
      .filter((i) => !comparing || !changedOnly || i.change !== 0)
      .sort((a, b) => (comparing && changedOnly ? Math.abs(b.change) - Math.abs(a.change) : 0) || a.name.localeCompare(b.name));
  }, [data, search, category, changedOnly, comparing]);

  const totals = useMemo(() => {
    if (!data) return null;
    const sum = (k) => data.categories.reduce((s, c) => s + (c[k] ?? 0), 0);
    return {
      quantity: sum('quantity'),
      compare: comparing ? sum('compare') : null,
      changed: data.items.filter((i) => i.change).length
    };
  }, [data, comparing]);

  const exportExcel = () => {
    const head = ['Item', 'Category'];
    if (comparing) head.push(`Stock ${data.compare.date}`);
    head.push(`Stock ${data.date}`);
    if (comparing) head.push('Change');
    const rows = listed.map((i) => {
      const r = [i.name, categoryLabel(i.category)];
      if (comparing) r.push(i.compare ?? '');
      r.push(i.quantity ?? '');
      if (comparing) r.push(i.change);
      return r;
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...rows]), 'Stock');
    XLSX.writeFile(wb, `stock-${data.date}${comparing ? `-vs-${data.compare.date}` : ''}.xlsx`);
  };

  const dateLabel = (d, live) => (live ? `${dayText(d)} · now` : dayText(d));
  const pageRows = listed.slice(0, page * PAGE);

  return (
    <div className="space-y-4">
      <div className="srf-toolbar !flex-row flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stock on</span>
          <input
            type="date"
            value={shownDate}
            min={earliest}
            max={today}
            onChange={(e) => {
              setDate(e.target.value);
              setCompare('');
            }}
          />
        </label>
        <ArrowRight className="mb-2.5 hidden h-4 w-4 rotate-180 text-slate-300 sm:block" />
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Compare with</span>
          <span className="flex items-center gap-1">
            <input
              type="date"
              value={comparing ? data.compare.date : ''}
              min={earliest}
              max={shownDate || today}
              onChange={(e) => setCompare(e.target.value || 'none')}
            />
            {comparing && (
              <button type="button" className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={() => setCompare('none')} title="No comparison">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        </label>
        <p className="mb-1 max-w-md text-[12px] leading-snug text-slate-500">
          <CalendarDays className="mr-1 inline h-3.5 w-3.5 text-slate-400" />
          The server saves every item's stock through the day; what it holds at midnight is that day's closing stock.
          {earliest && <> Kept from <b className="text-slate-700">{dayText(earliest)}</b>.</>}
        </p>
      </div>

      {error && (
        <div className="srf-card flex flex-col items-center gap-2 p-8 text-center text-[13px] text-slate-500">
          {error.message}
          <button
            type="button"
            className="srf-btn srf-btn-secondary"
            onClick={() => {
              if (date || compare) {
                setDate('');
                setCompare('');
              } else setAttempt((n) => n + 1);
            }}
          >
            {date || compare ? 'Show today' : 'Try again'}
          </button>
        </div>
      )}

      {!data && !error && (
        <div className="flex h-48 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-slate-500" />
        </div>
      )}

      {data && !error && (
        <>
          <div className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${comparing ? 'lg:grid-cols-4' : 'sm:grid-cols-2'}`}>
            {comparing && (
              <div className="srf-card p-3.5">
                <p className="text-xl font-bold leading-none text-slate-900">{num(totals.compare)}</p>
                <p className="mt-1 truncate text-[11px] font-medium text-slate-500">Pieces · {dateLabel(data.compare.date, data.compare.live)}</p>
              </div>
            )}
            <div className="srf-card p-3.5">
              <p className="text-xl font-bold leading-none text-slate-900">{num(totals.quantity)}</p>
              <p className="mt-1 truncate text-[11px] font-medium text-slate-500">Pieces · {dateLabel(data.date, data.live)}</p>
            </div>
            {comparing && (
              <div className="srf-card p-3.5">
                <p className={`text-xl font-bold leading-none ${changeTone(totals.quantity - totals.compare)}`}>
                  {signed(totals.quantity - totals.compare)}
                </p>
                <p className="mt-1 truncate text-[11px] font-medium text-slate-500">Change in pieces</p>
              </div>
            )}
            <div className="srf-card p-3.5">
              <p className="text-xl font-bold leading-none text-slate-900">{num(comparing ? totals.changed : data.items.length)}</p>
              <p className="mt-1 truncate text-[11px] font-medium text-slate-500">{comparing ? 'Items whose stock changed' : 'Items'}</p>
            </div>
          </div>

          <div className="srf-card overflow-hidden">
            <div className="px-4 pt-4 sm:px-5">
              <h3 className="font-display text-sm font-bold text-slate-900">By category</h3>
              <p className="text-[11px] text-slate-400">Click a category to list its items</p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-max text-left text-[12px]">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 sm:px-5">Category</th>
                    {comparing && <th className="px-3 py-2 text-right">{dayText(data.compare.date)}</th>}
                    <th className="px-3 py-2 text-right">{dayText(data.date)}</th>
                    {comparing && <th className="px-3 py-2 text-right">Change</th>}
                    <th className="px-4 py-2 text-right sm:px-5">{comparing ? 'Items changed' : 'Items'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.categories.map((c) => (
                    <tr
                      key={c.category || '__none__'}
                      onClick={() => setCategory(category === c.category ? null : c.category)}
                      className={`cursor-pointer hover:bg-slate-50 ${category === c.category ? 'bg-indigo-50/60' : ''}`}
                    >
                      <td className={`px-4 py-2 font-medium sm:px-5 ${c.category ? 'text-slate-800' : 'italic text-slate-500'}`}>
                        {categoryLabel(c.category)}
                      </td>
                      {comparing && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{num(c.compare)}</td>}
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-800">{num(c.quantity)}</td>
                      {comparing && (
                        <td className={`px-3 py-2 text-right font-semibold tabular-nums ${changeTone(c.change)}`}>{signed(c.change)}</td>
                      )}
                      <td className="px-4 py-2 text-right tabular-nums text-slate-500 sm:px-5">
                        {comparing ? `${c.changed} / ${c.items}` : c.items}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="srf-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
              <h3 className="mr-auto font-display text-sm font-bold text-slate-900">
                Items
                {category !== null && (
                  <button
                    type="button"
                    onClick={() => setCategory(null)}
                    className="ml-2 inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700"
                  >
                    {categoryLabel(category)} <X className="h-3 w-3" />
                  </button>
                )}
              </h3>
              <label className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item" className="!pl-8" />
              </label>
              {comparing && (
                <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
                  <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
                  Changed only
                </label>
              )}
              <button type="button" onClick={exportExcel} className="srf-btn srf-btn-secondary" disabled={!listed.length}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </button>
            </div>
            {comparing && <p className="px-4 pt-1 text-[11px] text-slate-400 sm:px-5">Click an item to see the orders between the two days</p>}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-max text-left text-[12px]">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 sm:px-5">Item</th>
                    <th className="px-3 py-2">Category</th>
                    {comparing && <th className="px-3 py-2 text-right">{dayText(data.compare.date)}</th>}
                    <th className="px-3 py-2 text-right">{dayText(data.date)}</th>
                    {comparing && <th className="px-4 py-2 text-right sm:px-5">Change</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageRows.map((i) => (
                    <React.Fragment key={i.id}>
                      <tr
                        onClick={() => comparing && setOpen(open === i.id ? null : i.id)}
                        className={comparing ? `cursor-pointer hover:bg-slate-50 ${open === i.id ? 'bg-slate-50' : ''}` : ''}
                      >
                        <td className="px-4 py-2 font-medium text-slate-800 sm:px-5">
                          {comparing && (
                            <ChevronDown
                              className={`mr-1 inline h-3.5 w-3.5 text-slate-400 transition-transform ${open === i.id ? '' : '-rotate-90'}`}
                            />
                          )}
                          {i.name}
                          {i.quantity == null && <span className="ml-1.5 text-[10.5px] text-slate-400">(removed)</span>}
                          {i.compare == null && comparing && <span className="ml-1.5 text-[10.5px] text-slate-400">(new)</span>}
                        </td>
                        <td className="px-3 py-2 text-slate-500">{categoryLabel(i.category)}</td>
                        {comparing && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{num(i.compare)}</td>}
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-800">{num(i.quantity)}</td>
                        {comparing && (
                          <td className={`px-4 py-2 text-right font-semibold tabular-nums sm:px-5 ${changeTone(i.change)}`}>
                            {signed(i.change)}
                          </td>
                        )}
                      </tr>
                      {open === i.id && (
                        <tr>
                          <td colSpan={5} className="bg-slate-50 px-4 pb-3 pt-1 sm:px-5">
                            <Movements item={i} from={data.compare.date} to={data.date} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {listed.length === 0 && (
              <p className="px-5 py-8 text-center text-[13px] text-slate-400">
                {comparing && changedOnly ? 'No item changed between these days.' : 'No items.'}
              </p>
            )}
            {listed.length > pageRows.length && (
              <div className="p-3 text-center">
                <button type="button" className="srf-btn srf-btn-secondary" onClick={() => setPage((p) => p + 1)}>
                  Show more ({num(listed.length - pageRows.length)} left)
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default DailyStock;
