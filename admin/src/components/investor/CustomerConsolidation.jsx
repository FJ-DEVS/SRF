import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { FileSpreadsheet, Plus, Search, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import PdfButton from '../PdfButton';
import ReportState from './ReportState';
import { PeriodTabs, StatTiles, FilterRow } from './InvestorBits';
import { useReport } from './useReport';
import { useMonths, periodQuery, periodText, spanLabel, perUnit, unitOf, num } from './salesReport';
import { NO_CATEGORY_ID, categoryId, categoryLabel, categoryName } from '../../utils/categorySales';
import { downloadReportPdf } from '../../utils/reportPdf';

// Customer-wise consolidation: every customer who bought in the period, one
// row each, and the sheets they took — a column per category picked, or a
// column per day / week / month of the period. Net sheets: billed, less
// returns. Whatever is on screen is what the PDF and Excel hold.

const COLUMNS_KEY = 'consolidation.columns';
const PAGE = 50;
const OTHER = '__other__';
const UNASSIGNED = 'Not assigned';

// The columns the report opens with, until someone picks their own
const DEFAULT_COLUMNS = [/^0?\.8\s*(mm)?$/i, /^1(\.0)?\s*(mm)?$/i, /acrylic/i];

const storedColumns = () => {
  try {
    const ids = JSON.parse(localStorage.getItem(COLUMNS_KEY));
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : null;
  } catch {
    return null;
  }
};

const sum = (list) => list.reduce((a, b) => a + b, 0);

const CustomerConsolidation = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [period, setPeriod] = useMonths();
  const { data, error, loading, retry } = useReport('/orders/stats/customer-categories', {
    ...periodQuery(period),
    all: 1,
    monthly: 1
  });
  const { data: categoryList } = useReport('/categories');

  const [view, setView] = useState('category'); // or 'time'
  const [picked, setPicked] = useState(storedColumns);
  const [timeCategory, setTimeCategory] = useState('');
  const [search, setSearch] = useState('');
  const [salesman, setSalesman] = useState('');
  const [showAll, setShowAll] = useState(false);

  const customers = useMemo(() => data?.customers || [], [data]);
  const months = data?.months || [];

  // Every category there is, then any no longer listed that still sold
  const categories = useMemo(() => {
    const ids = new Set((categoryList || []).map((c) => categoryId(c.name)));
    for (const c of customers) for (const cat of c.categories) ids.add(categoryId(cat.name));
    return [...ids];
  }, [categoryList, customers]);

  const columns = useMemo(() => {
    if (picked) return picked.filter((id) => categories.includes(id));
    const usual = DEFAULT_COLUMNS.flatMap((re) => categories.filter((id) => id !== NO_CATEGORY_ID && re.test(id.trim())));
    return usual.length ? [...new Set(usual)] : categories.slice(0, 3);
  }, [picked, categories]);
  const unpicked = categories.filter((id) => !columns.includes(id));

  const pick = (ids) => {
    setPicked(ids);
    try {
      localStorage.setItem(COLUMNS_KEY, JSON.stringify(ids));
    } catch {
      // not remembered — fine
    }
  };

  const salesmen = [...new Set(customers.map((c) => c.salesman || UNASSIGNED))].sort((a, b) => a.localeCompare(b));
  // A salesman picked in one period may have no customers in the next
  const onlySalesman = salesmen.includes(salesman) ? salesman : '';
  const term = search.trim().toLowerCase();
  const matching = customers.filter(
    (c) =>
      (!onlySalesman || (c.salesman || UNASSIGNED) === onlySalesman) &&
      (!term || c.name.toLowerCase().includes(term))
  );

  const byTime = view === 'time';
  const onlyCategory = categories.includes(timeCategory) ? timeCategory : '';

  // Each customer's sheets under the columns picked. Categories without a
  // column of their own go in "Other", so a row always adds up to its total.
  const categoryTable = () => {
    const all = matching.map((c) => {
      const of = new Map(c.categories.map((cat) => [categoryId(cat.name), cat.total]));
      const cells = columns.map((id) => of.get(id) || 0);
      return { ...c, cells: [...cells, c.total - sum(cells)] };
    });
    // Looked at category by category: two others can cancel out to 0
    const hasOther = matching.some((c) => c.categories.some((cat) => !columns.includes(categoryId(cat.name))));
    return {
      heads: [
        ...columns.map((id) => ({ key: id, label: categoryLabel(categoryName(id)) })),
        ...(hasOther ? [{ key: OTHER, label: 'Other' }] : [])
      ],
      rows: hasOther ? all : all.map((r) => ({ ...r, cells: r.cells.slice(0, -1) }))
    };
  };
  const timeTable = () => ({
    heads: months.map((m) => ({ key: m.key, label: m.label })),
    rows: onlyCategory
      ? matching
          .map((c) => ({ c, cat: c.categories.find((x) => categoryId(x.name) === onlyCategory) }))
          .filter(({ cat }) => cat)
          .map(({ c, cat }) => ({ ...c, total: cat.total, returned: cat.returned, cells: cat.monthly }))
          .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      : matching.map((c) => ({ ...c, cells: c.monthly }))
  });

  const { heads, rows } = byTime ? timeTable() : categoryTable();
  const totals = heads.map((_, i) => sum(rows.map((r) => r.cells[i])));
  const total = sum(rows.map((r) => r.total));
  const listed = showAll ? rows : rows.slice(0, PAGE);

  const head = ['#', 'Customer', 'Salesman', ...heads.map((h) => h.label), 'Total sheets'];
  const body = rows.map((r, i) => [i + 1, r.name, r.salesman || UNASSIGNED, ...r.cells, r.total]);
  const foot = ['', `Total — ${num(rows.length)} customers`, '', ...totals, total];
  const details = [
    `Period: ${spanLabel(period)}${months.length ? ` (${months[0].span} to ${months[months.length - 1].span})` : ''}`,
    ...(byTime && onlyCategory ? [`Category: ${categoryLabel(categoryName(onlyCategory))}`] : []),
    ...(onlySalesman ? [`Salesman: ${onlySalesman}`] : []),
    ...(term ? [`Search: ${search.trim()}`] : []),
    `${num(rows.length)} customers, ${num(total)} sheets in total`
  ];
  const title = byTime ? `Customer consolidation ${perUnit(unitOf(data))}` : 'Customer consolidation by category';

  const exportPdf = () =>
    downloadReportPdf({
      title,
      subtitle: 'Sheets each customer bought — billed, less returns',
      details,
      tables: [{
        head: [head],
        body: body.map((r) => r.map((v, i) => (i > 2 ? num(v) : v))),
        foot: [foot.map((v, i) => (i > 2 ? num(v) : v))]
      }]
    });
  const exportExcel = () => {
    const sheet = XLSX.utils.aoa_to_sheet([[title], ...details.map((d) => [d]), [], head, ...body, foot]);
    sheet['!cols'] = head.map((_, i) => ({ wch: i === 0 ? 5 : i === 1 ? 34 : i === 2 ? 20 : 13 }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Consolidation');
    XLSX.writeFile(book, `customer-consolidation_${period}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const base = user?.role === 'branch_manager' ? '/branch-manager' : '/investor';
  const openCustomer = (id) => navigate(`${base}/customers/view?customer=${id}&period=${period}`);
  const cell = 'px-3 py-2 text-right tabular-nums';

  return (
    <div className="space-y-3 sm:space-y-4">
      <FilterRow>
        <PeriodTabs months={period} onChange={setPeriod} />
        <label className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer…"
            className="w-48 !pl-8"
            aria-label="Search customer"
          />
        </label>
        <select value={onlySalesman} onChange={(e) => setSalesman(e.target.value)} aria-label="Salesman" className="max-w-[200px]">
          <option value="">All salesmen</option>
          {salesmen.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportExcel} disabled={!rows.length || loading} className="srf-btn srf-btn-secondary">
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          {rows.length > 0 && !loading && <PdfButton onExport={exportPdf} />}
        </div>
      </FilterRow>

      {!data ? (
        <ReportState error={error} retry={retry} />
      ) : (
        <div className={`space-y-3 sm:space-y-4 ${loading ? 'opacity-60' : ''}`}>
          <StatTiles
            tiles={[
              { label: 'Total sheets', hint: spanLabel(period), value: num(total) },
              { label: 'Customers', hint: spanLabel(period), value: num(rows.length) },
              { label: 'Sheets returned', value: num(sum(rows.map((r) => r.returned))) },
              { label: 'Top customer', value: rows[0]?.name || '—', hint: rows[0] && `${num(rows[0].total)} sheets` }
            ]}
          />

          <div className="srf-card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-slate-900">Sheets per customer</h3>
                <p className="text-[11px] text-slate-400">
                  Billed, less returns, over {periodText(period)}. Click a customer for their own report.
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-semibold" role="group" aria-label="Columns">
                {[['category', 'By category'], ['time', `Sheets ${perUnit(unitOf(data))}`]].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setView(id)}
                    aria-pressed={view === id}
                    className={`rounded-md px-2.5 py-1 ${view === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 px-4 sm:px-5">
              {byTime ? (
                <select value={onlyCategory} onChange={(e) => setTimeCategory(e.target.value)} aria-label="Category">
                  <option value="">All categories</option>
                  {categories.map((id) => <option key={id} value={id}>{categoryLabel(categoryName(id))}</option>)}
                </select>
              ) : (
                <>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Columns</span>
                  {columns.map((id) => {
                    const label = categoryLabel(categoryName(id));
                    return (
                      <button
                        key={id}
                        type="button"
                        className="srf-chip"
                        onClick={() => pick(columns.filter((x) => x !== id))}
                        aria-label={`Remove column ${label}`}
                        title="Remove this column"
                      >
                        {label} <X className="h-3 w-3 text-slate-400" />
                      </button>
                    );
                  })}
                  {unpicked.length > 0 && (
                    <>
                      <select value="" onChange={(e) => pick([...columns, e.target.value])} aria-label="Add a category column">
                        <option value="" disabled>+ Add column</option>
                        {unpicked.map((id) => <option key={id} value={id}>{categoryLabel(categoryName(id))}</option>)}
                      </select>
                      <button type="button" className="srf-chip" onClick={() => pick([...columns, ...unpicked])}>
                        <Plus className="h-3 w-3" /> All categories
                      </button>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-max text-left text-[12px]">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 sm:px-5">Customer</th>
                    <th className="px-3 py-2">Salesman</th>
                    {heads.map((h) => <th key={h.key} className="px-3 py-2 text-right">{h.label}</th>)}
                    <th className="px-4 py-2 text-right sm:px-5">Total sheets</th>
                  </tr>
                </thead>
                {rows.length > 0 && (
                  <tbody className="divide-y divide-slate-100">
                    <tr className="bg-slate-50 font-semibold text-slate-900">
                      <td className="px-4 py-2 sm:px-5">All {num(rows.length)} customers</td>
                      <td />
                      {totals.map((t, i) => <td key={heads[i].key} className={cell}>{num(t)}</td>)}
                      <td className="px-4 py-2 text-right tabular-nums sm:px-5">{num(total)}</td>
                    </tr>
                    {listed.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-medium text-slate-800 sm:px-5">
                          <button type="button" className="text-left hover:underline" onClick={() => openCustomer(r.id)}>{r.name}</button>
                        </td>
                        <td className={`px-3 py-2 ${r.salesman ? 'text-slate-600' : 'italic text-slate-400'}`}>{r.salesman || UNASSIGNED}</td>
                        {r.cells.map((v, i) => (
                          <td key={heads[i].key} className={`${cell} ${v ? 'text-slate-700' : 'text-slate-300'}`}>{v ? num(v) : '—'}</td>
                        ))}
                        <td className="px-4 py-2 text-right font-semibold tabular-nums text-slate-900 sm:px-5">{num(r.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
              {rows.length === 0 && (
                <p className="px-5 py-8 text-center text-[13px] text-slate-400">
                  {customers.length ? 'No customer matches these filters.' : 'No customer bought anything in this period.'}
                </p>
              )}
            </div>
            {rows.length > PAGE && (
              <div className="border-t border-slate-100 px-4 py-2.5 text-center">
                <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-500">
                  {showAll ? 'Show fewer' : `Show all ${num(rows.length)}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerConsolidation;
