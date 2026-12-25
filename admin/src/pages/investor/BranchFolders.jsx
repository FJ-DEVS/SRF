import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { FileSpreadsheet, Search } from 'lucide-react';
import api from '../../utils/api';
import PageHeader from '../../components/PageHeader';
import PdfButton from '../../components/PdfButton';
import Pagination from '../../components/Pagination';
import ReportState from '../../components/investor/ReportState';
import { StatTiles } from '../../components/investor/InvestorBits';
import { useReport } from '../../components/investor/useReport';
import { num } from '../../components/investor/salesReport';
import { downloadReportPdf } from '../../utils/reportPdf';
import { SHADE_CARD_STATUS, exportShadeCardOrders } from '../../utils/shadeCards';

// Shade cards (folders) for the branch manager: what each salesman was
// allocated, has given out and has left, and every order behind it as a
// filtered sheet. Nothing here can be changed.

const MEASURES = [
  { key: 'left', label: 'Balance' },
  { key: 'given', label: 'Given' },
  { key: 'allocated', label: 'Allocated' }
];
const TH = 'px-3 py-2 text-right whitespace-nowrap';
const HEAD = 'border-y border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-400';

const BySalesman = () => {
  const { data, error, retry } = useReport('/branch-reports/folders');
  const [measure, setMeasure] = useState('left');
  const [query, setQuery] = useState('');
  const [card, setCard] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.salesmen || []).filter((s) => !q || s.name.toLowerCase().includes(q));
  }, [data, query]);
  if (!data) return <ReportState error={error} retry={retry} />;

  const cards = card ? data.cards.filter((c) => c.id === card) : data.cards;
  // One card picked: the totals are that card's
  const figure = (row, key) => (card ? row.cards[card]?.[key] ?? 0 : row[key]);
  const sum = (key) => rows.reduce((n, r) => n + figure(r, key), 0);
  const cardSum = (id, key) => rows.reduce((n, r) => n + (r.cards[id]?.[key] ?? 0), 0);

  // Allocated / Given / Balance for every card, a sheet each, after a summary
  const exportExcel = () => {
    const book = XLSX.utils.book_new();
    const add = (name, table) => {
      const sheet = XLSX.utils.aoa_to_sheet(table);
      sheet['!cols'] = table[0].map((_, i) => ({ wch: i ? 12 : 26 }));
      XLSX.utils.book_append_sheet(book, sheet, name);
    };
    add('Summary', [
      ['Salesman', 'Allocated', 'Given', 'Balance'],
      ...rows.map((r) => [r.name, figure(r, 'allocated'), figure(r, 'given'), figure(r, 'left')]),
      ['Total', sum('allocated'), sum('given'), sum('left')]
    ]);
    for (const m of [...MEASURES].reverse()) {
      add(m.label, [
        ['Salesman', ...cards.map((c) => c.name), 'Total'],
        ...rows.map((r) => [r.name, ...cards.map((c) => r.cards[c.id]?.[m.key] ?? 0), figure(r, m.key)]),
        ['Total', ...cards.map((c) => cardSum(c.id, m.key)), sum(m.key)]
      ]);
    }
    XLSX.writeFile(book, `folders-by-salesman_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const exportPdf = () =>
    downloadReportPdf({
      title: 'Shade cards by salesman',
      subtitle: 'Each figure is allocated / given / balance',
      tables: [{
        head: [['Salesman', ...cards.map((c) => c.name), 'Total']],
        body: rows.map((r) => [
          r.name,
          ...cards.map((c) => MEASURES.map((m) => num(r.cards[c.id]?.[m.key])).reverse().join(' / ')),
          MEASURES.map((m) => num(figure(r, m.key))).reverse().join(' / ')
        ])
      }]
    });

  return (
    <>
      <StatTiles
        tiles={[
          { label: 'Allocated to salesmen', value: num(sum('allocated')) },
          { label: 'Given out', value: num(sum('given')) },
          { label: 'Balance with salesmen', value: num(sum('left')) }
        ]}
      />
      <div className="srf-toolbar !flex-row flex-wrap items-center gap-3">
        <label className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search salesman…" className="w-48 !pl-8" aria-label="Search salesman" />
        </label>
        <select value={card} onChange={(e) => setCard(e.target.value)} aria-label="Shade card" className="max-w-[200px]">
          <option value="">All shade cards</option>
          {data.cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportExcel} disabled={!rows.length} className="srf-btn srf-btn-secondary">
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          <PdfButton onExport={exportPdf} />
        </div>
      </div>
      <div className="srf-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">Every salesman</h3>
            <p className="text-[11px] text-slate-400">Totals first, then each shade card&apos;s {MEASURES.find((m) => m.key === measure).label.toLowerCase()}</p>
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-semibold" role="group" aria-label="Figure shown per shade card">
            {MEASURES.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={measure === m.key}
                onClick={() => setMeasure(m.key)}
                className={`rounded-md px-2.5 py-1 ${measure === m.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-max text-left text-[12px]">
            <thead>
              <tr className={HEAD}>
                <th className="sticky left-0 z-10 bg-slate-50 px-4 py-2 sm:px-5">Salesman</th>
                <th className={TH}>Allocated</th>
                <th className={TH}>Given</th>
                <th className={`${TH} border-r border-slate-200`}>Balance</th>
                {cards.map((c) => <th key={c.id} className={TH}>{c.name}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="sticky left-0 z-10 bg-white px-4 py-2 font-medium text-slate-800 sm:px-5">{r.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{num(figure(r, 'allocated'))}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{num(figure(r, 'given'))}</td>
                  <td className="border-r border-slate-200 px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{num(figure(r, 'left'))}</td>
                  {cards.map((c) => {
                    const cell = r.cards[c.id];
                    const none = !cell || (!cell.allocated && !cell.given);
                    return (
                      <td
                        key={c.id}
                        className={`px-3 py-2 text-right tabular-nums ${none ? 'text-slate-300' : 'text-slate-700'}`}
                        title={none ? 'None allocated' : `${c.name}: ${num(cell.allocated)} allocated, ${num(cell.given)} given, ${num(cell.left)} left`}
                      >
                        {none ? '—' : num(cell[measure])}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold tabular-nums text-slate-900">
                  <td className="sticky left-0 z-10 bg-slate-50 px-4 py-2 sm:px-5">Total</td>
                  <td className="px-3 py-2 text-right">{num(sum('allocated'))}</td>
                  <td className="px-3 py-2 text-right">{num(sum('given'))}</td>
                  <td className="border-r border-slate-200 px-3 py-2 text-right">{num(sum('left'))}</td>
                  {cards.map((c) => <td key={c.id} className="px-3 py-2 text-right">{num(cardSum(c.id, measure))}</td>)}
                </tr>
              </tfoot>
            )}
          </table>
          {rows.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-slate-400">No salesmen found.</p>}
        </div>
      </div>
    </>
  );
};

const NO_FILTERS = { status: 'active', salesman: '', shadeCard: '', recipientType: '', from: '', to: '' };

const Orders = () => {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [options, setOptions] = useState({ salesmen: [], cards: [], types: [] });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => {
    const load = (key, url) =>
      api
        .get(url)
        .then((res) => setOptions((o) => ({ ...o, [key]: res.data?.data || [] })))
        .catch(() => {});
    load('salesmen', '/salesman/names');
    load('cards', '/shade-cards/cards');
    load('types', '/shade-cards/recipient-types');
  }, []);

  const params = Object.fromEntries(Object.entries({ ...filters, search }).filter(([, v]) => v));
  const { data, body, error, loading, retry } = useReport('/shade-cards/orders', { ...params, page, limit });
  const pick = (key) => (e) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPage(1);
  };

  // A column per shade card on these orders, in the list's order
  const columns = useMemo(() => {
    const names = new Set((data || []).flatMap((o) => o.items.map((i) => i.name)));
    const listed = options.cards.map((c) => c.name).filter((n) => names.has(n));
    return [...new Set([...listed, ...names])];
  }, [data, options.cards]);

  const exportExcel = async () => {
    setExporting(true);
    setExportError('');
    try {
      await exportShadeCardOrders(params);
    } catch (e) {
      setExportError(e.response?.data?.message || 'Could not make the Excel file');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="srf-toolbar !flex-row flex-wrap items-center gap-2.5">
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search name, town, order no…" className="w-56" aria-label="Search orders" />
        <select value={filters.salesman} onChange={pick('salesman')} aria-label="Salesman" className="max-w-[180px]">
          <option value="">All salesmen</option>
          {options.salesmen.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          <option value="office">Office</option>
        </select>
        <select value={filters.shadeCard} onChange={pick('shadeCard')} aria-label="Shade card" className="max-w-[180px]">
          <option value="">All shade cards</option>
          {options.cards.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
        <select value={filters.recipientType} onChange={pick('recipientType')} aria-label="Customer type" className="max-w-[180px]">
          <option value="">All customer types</option>
          {options.types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={filters.status} onChange={pick('status')} aria-label="Status" className="max-w-[180px]">
          <option value="active">All but cancelled</option>
          {Object.entries(SHADE_CARD_STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
        </select>
        <span className="flex items-center gap-1.5 text-[12px] text-slate-400">
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={pick('from')} aria-label="From date" />
          to
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={pick('to')} aria-label="To date" />
        </span>
        {(JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) || typed) && (
          <button
            type="button"
            className="srf-btn srf-btn-secondary"
            onClick={() => {
              setFilters(NO_FILTERS);
              setTyped('');
              setPage(1);
            }}
          >
            Clear
          </button>
        )}
        <button type="button" onClick={exportExcel} disabled={exporting || !data?.length} className="srf-btn srf-btn-secondary ml-auto">
          <FileSpreadsheet className="h-3.5 w-3.5" /> {exporting ? 'Making…' : 'Excel'}
        </button>
      </div>
      {exportError && <p className="text-[12px] text-rose-600">{exportError}</p>}
      {!data ? (
        <ReportState error={error} retry={retry} />
      ) : (
        <div className={`srf-card overflow-hidden ${loading ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead>
                <tr className={HEAD}>
                  <th className="px-4 py-2 sm:px-5">Date</th>
                  <th className="px-3 py-2">Order</th>
                  <th className="px-3 py-2">Salesman</th>
                  <th className="px-3 py-2">Given to</th>
                  <th className="px-3 py-2">Town</th>
                  {columns.map((c) => <th key={c} className={TH}>{c}</th>)}
                  <th className={TH}>Total</th>
                  <th className="px-4 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.map((o) => {
                  const qty = new Map(o.items.map((i) => [i.name, i.quantity]));
                  return (
                    <tr key={o._id}>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-500 sm:px-5">
                        {new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </td>
                      <td className="px-3 py-2 text-slate-500">{o.orderNumber}</td>
                      <td className="px-3 py-2 text-slate-700">{o.salesmanName}</td>
                      <td className="max-w-[240px] truncate px-3 py-2 font-medium text-slate-800" title={o.recipientName}>
                        {o.recipientName} <span className="font-normal text-slate-400">· {o.recipientType}</span>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{o.town}</td>
                      {columns.map((c) => <td key={c} className="px-3 py-2 text-right tabular-nums text-slate-700">{qty.get(c) ?? ''}</td>)}
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{num(o.totalQuantity)}</td>
                      <td className="px-4 py-2">
                        <span className={`srf-badge !normal-case ${SHADE_CARD_STATUS[o.status]?.badge || ''}`}>{SHADE_CARD_STATUS[o.status]?.label || o.status}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {data.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-slate-400">No shade card orders match.</p>}
          </div>
          <Pagination
            currentPage={page}
            totalPages={body.pagination.pages}
            totalItems={body.pagination.total}
            itemsPerPage={limit}
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setLimit(n);
              setPage(1);
            }}
          />
        </div>
      )}
    </>
  );
};

const BranchFolders = () => {
  const [tab, setTab] = useState('salesmen');
  return (
    <div className="srf-page">
      <PageHeader title="Folders" subtitle="Shade cards allocated to each salesman, given out and still left" />
      <div className="inline-flex self-start rounded-lg border border-slate-200 bg-white p-0.5 text-[13px] font-medium" role="tablist">
        {[['salesmen', 'By salesman'], ['orders', 'Every order']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`rounded-md px-3.5 py-1.5 ${tab === key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'salesmen' ? <BySalesman /> : <Orders />}
    </div>
  );
};

export default BranchFolders;
