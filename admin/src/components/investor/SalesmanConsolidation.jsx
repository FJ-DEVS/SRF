import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, FileSpreadsheet, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import PdfButton from '../PdfButton';
import ReportState from './ReportState';
import { FilterRow } from './InvestorBits';
import { useReport } from './useReport';
import { num } from './salesReport';
import { categoryLabel } from '../../utils/categorySales';
import { downloadReportPdf } from '../../utils/reportPdf';
import { downloadMovementExcel } from '../../utils/movementExcel';

// Salesman-wise consolidation, laid out like Tally's Movement Analysis: the
// sheets that went out between two dates, a column per category (stock
// group) and a row per salesman. Condensed shows the salesmen alone; opened
// up, each one's customers are listed underneath. Excel and PDF hold what is
// on screen — the same columns, and the same salesmen opened.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// "1-Dec-26", as Tally writes it
const tallyDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return `${d}-${MONTHS[m - 1]}-${String(y).slice(2)}`;
};
const presets = () => {
  const now = new Date();
  const [y, m] = [now.getFullYear(), now.getMonth()];
  return [
    { label: 'This month', from: ymd(new Date(y, m, 1)), to: ymd(now) },
    { label: 'Last month', from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) },
    { label: 'This year', from: ymd(new Date(m >= 3 ? y : y - 1, 3, 1)), to: ymd(now), title: 'This financial year, from 1 April' }
  ];
};
const BASES = { branch_manager: '/branch-manager', investor: '/investor' };

const SalesmanConsolidation = () => {
  const { user } = useAuth();
  const base = BASES[user?.role]; // the admin has no customer report to open
  const [range, setRange] = useState(() => {
    const { from, to } = presets()[0];
    return { from, to };
  });
  // The dates as typed; the report only follows once they make a period
  const [typed, setTyped] = useState(range);
  const { data, error, loading, retry } = useReport('/branch-reports/movement', range);
  const [hidden, setHidden] = useState([]);
  const [open, setOpen] = useState([]);
  const [query, setQuery] = useState('');
  const [exportError, setExportError] = useState('');

  const pickRange = (next) => {
    setTyped(next);
    if (next.from && next.to && next.from <= next.to) setRange(next);
  };
  const badRange = !typed.from || !typed.to || typed.from > typed.to;

  const columns = (data?.categories || []).filter((c) => !hidden.includes(c));
  const has = (row) => columns.some((c) => row.cells[c] !== undefined);
  const term = query.trim().toLowerCase();
  // A search keeps the customers it finds, and adds only those up
  const groups = (data?.salesmen || [])
    .map((s) => {
      const customers = s.customers.filter(
        (c) => has(c) && (!term || s.name.toLowerCase().includes(term) || c.name.toLowerCase().includes(term))
      );
      const cells = {};
      for (const c of customers) for (const k of Object.keys(c.cells)) cells[k] = (cells[k] || 0) + c.cells[k];
      return { ...s, customers, cells };
    })
    .filter((s) => s.customers.length);
  const isOpen = (s) => open.includes(s.id);
  const allOpen = groups.length > 0 && groups.every(isOpen);
  const noneOpen = !groups.some(isOpen);
  const totals = columns.map((c) => groups.reduce((n, s) => n + (s.cells[c] || 0), 0));

  const period = `${tallyDate(range.from)} to ${tallyDate(range.to)}`;
  const row = (r) => columns.map((c) => r.cells[c] ?? null);
  const fileBase = `movement-analysis_${range.from}_to_${range.to}`;

  const exportExcel = () => {
    setExportError('');
    try {
      downloadMovementExcel(
        {
          period,
          columns: columns.map(categoryLabel),
          groups: groups.map((s) => ({
            name: s.name,
            cells: row(s),
            customers: isOpen(s) ? s.customers.map((c) => ({ name: c.name, cells: row(c) })) : []
          })),
          totals
        },
        `${fileBase}.xlsx`
      );
    } catch (e) {
      console.error('Movement Excel error:', e);
      setExportError('Could not make the Excel file');
    }
  };
  const exportPdf = () => {
    const bold = (content) => ({ content, styles: { fontStyle: 'bold' } });
    const text = (r) => row(r).map((v) => (v === null ? '' : num(v)));
    return downloadReportPdf({
      title: 'Movement Analysis',
      subtitle: `${period} · outward quantity, less returns`,
      details: term ? [`Search: ${query.trim()}`] : [],
      orientation: columns.length > 6 ? 'landscape' : 'portrait',
      tables: [{
        head: [['Particulars', ...columns.map(categoryLabel)]],
        body: groups.flatMap((s) => [
          [s.name, ...text(s)].map(bold),
          ...(isOpen(s) ? s.customers.map((c) => [`     ${c.name}`, ...text(c)]) : [])
        ]),
        foot: [['Grand Total', ...totals.map(num)]]
      }]
    });
  };

  const qty = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
  const show = (v) => (v === undefined ? '' : num(v));

  return (
    <div className="space-y-3 sm:space-y-4">
      <FilterRow>
        <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-slate-500">
          <input type="date" value={typed.from} onChange={(e) => pickRange({ ...typed, from: e.target.value })} aria-label="From date" />
          to
          <input type="date" value={typed.to} onChange={(e) => pickRange({ ...typed, to: e.target.value })} aria-label="To date" />
        </span>
        {presets().map((p) => (
          <button
            key={p.label}
            type="button"
            title={p.title}
            onClick={() => pickRange({ from: p.from, to: p.to })}
            className={`srf-chip ${range.from === p.from && range.to === p.to ? 'srf-chip-active' : ''}`}
          >
            {p.label}
          </button>
        ))}
        <label className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Salesman or customer…" className="w-64 !pl-8" aria-label="Search salesman or customer" />
        </label>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportExcel} disabled={!groups.length || loading} className="srf-btn srf-btn-secondary">
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          {groups.length > 0 && !loading && <PdfButton onExport={exportPdf} />}
        </div>
      </FilterRow>
      {badRange && <p className="text-[12px] text-rose-600">Pick a from date that is on or before the to date.</p>}
      {exportError && <p className="text-[12px] text-rose-600">{exportError}</p>}

      {!data ? (
        <ReportState error={error} retry={retry} />
      ) : (
        <div className={`srf-card overflow-hidden ${loading ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">Sheets sold, {period}</h3>
              <p className="text-[11px] text-slate-400">Billed, less returns. Click a salesman for their customers — Excel and PDF hold what is open here.</p>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-semibold" role="group" aria-label="View">
              {[['Condensed', noneOpen, []], ['Detailed', allOpen, groups.map((s) => s.id)]].map(([label, on, ids]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setOpen(ids)}
                  className={`rounded-md px-2.5 py-1 ${on ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {data.categories.length > 1 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 px-4 sm:px-5">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Columns</span>
              {data.categories.map((c) => {
                const on = !hidden.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setHidden(on ? [...hidden, c] : hidden.filter((x) => x !== c))}
                    className={`srf-chip ${on ? 'srf-chip-active' : ''}`}
                  >
                    {categoryLabel(c)}
                  </button>
                );
              })}
            </div>
          )}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead>
                <tr className="border-y border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="sticky left-0 z-10 bg-slate-50 px-4 py-2 sm:px-5">Particulars</th>
                  {columns.map((c) => <th key={c} className="px-3 py-2 text-right">{categoryLabel(c)}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groups.map((s) => (
                  <React.Fragment key={s.id}>
                    <tr className="font-semibold text-slate-900">
                      <td className="sticky left-0 z-10 bg-white px-4 py-2 sm:px-5">
                        <button
                          type="button"
                          aria-expanded={isOpen(s)}
                          onClick={() => setOpen(isOpen(s) ? open.filter((id) => id !== s.id) : [...open, s.id])}
                          className="flex items-center gap-1.5 text-left"
                        >
                          <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${isOpen(s) ? '' : '-rotate-90'}`} />
                          {s.name}
                          <span className="font-normal text-slate-400">{num(s.customers.length)}</span>
                        </button>
                      </td>
                      {columns.map((c) => <td key={c} className={qty}>{show(s.cells[c])}</td>)}
                    </tr>
                    {isOpen(s) && s.customers.map((c) => (
                      <tr key={c.id} className="text-slate-600">
                        <td className="sticky left-0 z-10 max-w-[320px] truncate bg-white py-1.5 pl-10 pr-4 sm:pl-11" title={c.name}>
                          {base && c.id !== 'deleted' ? (
                            <Link to={`${base}/customers/view?customer=${c.id}`} className="hover:underline">{c.name}</Link>
                          ) : c.name}
                        </td>
                        {columns.map((k) => <td key={k} className={`${qty} !py-1.5`}>{show(c.cells[k])}</td>)}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
              {groups.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-300 bg-slate-50 font-bold text-slate-900">
                    <td className="sticky left-0 z-10 bg-slate-50 px-4 py-2 sm:px-5">Grand Total</td>
                    {totals.map((t, i) => <td key={columns[i]} className={qty}>{num(t)}</td>)}
                  </tr>
                </tfoot>
              )}
            </table>
            {groups.length === 0 && (
              <p className="px-5 py-8 text-center text-[13px] text-slate-400">
                {data.salesmen.length ? 'Nothing matches the search and columns picked.' : 'Nothing billed between these dates.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SalesmanConsolidation;
