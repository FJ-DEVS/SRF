import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { FileSpreadsheet } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from 'recharts';
import PageHeader from '../../components/PageHeader';
import PdfButton from '../../components/PdfButton';
import ChartFrame from '../../components/ChartFrame';
import ReportState from '../../components/investor/ReportState';
import { PeriodTabs, StatTiles, FilterRow } from '../../components/investor/InvestorBits';
import { useReport } from '../../components/investor/useReport';
import { useMonths, periodQuery, periodText, perUnit, unitOf, num } from '../../components/investor/salesReport';
import { downloadReportPdf } from '../../utils/reportPdf';

// New counters (customers added) per salesman, set against the folders
// (shade cards) each gave out over the same time. The two run on very
// different scales, so they are always drawn side by side, never on one axis.

const FOLDERS = '#2a78d6';
const COUNTERS = '#1baf7a';
const PAGE = 50;
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
// Folders given for each new counter: "4.5", or a dash with none added
const perCounter = (r) => (r.counters ? (r.folders / r.counters).toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '—');

const Meter = ({ value, most, color, label }) => (
  <div className="flex items-center gap-2" title={`${label}: ${num(value)}`}>
    <span className="w-10 shrink-0 text-right font-semibold tabular-nums text-slate-900">{num(value)}</span>
    <div className="h-2.5 min-w-[70px] flex-1">
      {value > 0 && <div className="h-full rounded-r" style={{ width: `${Math.max(2, (value / most) * 100)}%`, backgroundColor: color }} />}
    </div>
  </div>
);

const Trend = ({ title, color, points, expanded }) => (
  <div className={`flex min-w-0 flex-col ${expanded ? 'min-h-0 flex-1' : ''}`}>
    <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-slate-600">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} /> {title}
    </p>
    <div className={expanded ? 'min-h-0 flex-1' : 'h-44'}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 16, right: 4, left: -20, bottom: 0 }}>
          <CartesianGrid stroke="#eef0f3" vertical={false} />
          <XAxis dataKey="label" stroke="#94a3b8" tickLine={false} axisLine={{ stroke: '#cbd5e1' }} style={{ fontSize: '11px' }} />
          <YAxis stroke="#94a3b8" tickLine={false} axisLine={false} allowDecimals={false} style={{ fontSize: '11px' }} />
          <Tooltip cursor={{ fill: '#f1f5f9' }} contentStyle={{ border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 12 }} itemStyle={{ color: '#334155' }} />
          <Bar dataKey="value" name={title} fill={color} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}>
            {points.length <= 7 && (
              <LabelList dataKey="value" position="top" formatter={(v) => (v ? num(v) : '')} style={{ fill: '#475569', fontSize: 11 }} />
            )}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  </div>
);

const BranchNewCounters = () => {
  const navigate = useNavigate();
  const [months, setMonths] = useMonths();
  const { data, error, loading, retry } = useReport('/branch-reports/new-counters', periodQuery(months));
  const [picked, setPicked] = useState('');
  const [showAll, setShowAll] = useState(false);

  const rows = data?.rows || [];
  const active = rows.filter((r) => r.counters || r.folders);
  const idle = rows.filter((r) => !r.counters && !r.folders);
  // A salesman picked in one period may have nothing in the next
  const salesman = rows.find((r) => r.id === picked) || null;
  const shown = salesman ? [salesman] : active;
  const total = (key) => shown.reduce((n, r) => n + r[key], 0);
  const points = (key) => (data?.months || []).map((m, i) => ({ label: m.label, value: shown.reduce((n, r) => n + r[key][i], 0) }));
  const most = (key) => Math.max(1, ...shown.map((r) => r[key]));
  const top = active.filter((r) => r.counters && r.id !== 'unassigned')[0];
  const customers = (data?.customers || []).filter((c) => !salesman || c.salesmanId === salesman.id);
  const listed = showAll ? customers : customers.slice(0, PAGE);

  const compareHead = ['Salesman', 'Folders given', 'New counters', 'Folders per new counter'];
  const compareBody = shown.map((r) => [r.name, r.folders, r.counters, perCounter(r)]);
  const listHead = ['Added on', 'Counter', 'Phone', 'Salesman', 'Folders given'];
  const listBody = customers.map((c) => [day(c.createdAt), c.name, c.phone, c.salesman || 'Not assigned', c.folders]);

  const exportPdf = () =>
    downloadReportPdf({
      title: 'New counters and folders given',
      subtitle: `Over ${periodText(months)}`,
      details: salesman ? [`Salesman: ${salesman.name}`] : [],
      orientation: 'portrait',
      tables: [
        {
          title: 'By salesman',
          head: [compareHead],
          body: compareBody.map((r) => [r[0], num(r[1]), num(r[2]), r[3]]),
          foot: [['Total', num(total('folders')), num(total('counters')), '']]
        },
        { title: 'New counters', head: [listHead], body: listBody }
      ]
    });
  const exportExcel = () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([compareHead, ...compareBody]), 'By salesman');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([listHead, ...listBody]), 'New counters');
    XLSX.writeFile(book, `new-counters_${months}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="srf-page">
      <PageHeader title="New Counters" subtitle="Customers added, for the salesman each is assigned to — against the folders that salesman gave out" />
      <FilterRow>
        <PeriodTabs months={months} onChange={setMonths} />
        <select value={salesman ? picked : ''} onChange={(e) => setPicked(e.target.value)} aria-label="Salesman" className="max-w-[200px]">
          <option value="">All salesmen</option>
          {[...rows].sort((a, b) => a.name.localeCompare(b.name)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportExcel} disabled={!data || loading} className="srf-btn srf-btn-secondary">
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          {data && !loading && <PdfButton onExport={exportPdf} />}
        </div>
      </FilterRow>

      {!data ? (
        <ReportState error={error} retry={retry} />
      ) : (
        <div className={`space-y-3 sm:space-y-4 ${loading ? 'opacity-60' : ''}`}>
          <StatTiles
            tiles={[
              { label: 'New counters', value: num(total('counters')) },
              { label: 'Folders given', value: num(total('folders')) },
              { label: 'Folders per new counter', value: perCounter({ folders: total('folders'), counters: total('counters') }) },
              { label: 'Most new counters', value: top ? top.name : '—', hint: top && num(top.counters) }
            ]}
          />

          <div className="srf-card overflow-hidden">
            <div className="px-4 pt-4 sm:px-5">
              <h3 className="font-display text-sm font-bold text-slate-900">Folders given and new counters, by salesman</h3>
              <p className="text-[11px] text-slate-400">Over {periodText(months)}. Each column&apos;s bars have their own scale.</p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-[12px]">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 sm:px-5">Salesman</th>
                    <th className="w-[30%] px-3 py-2">Folders given</th>
                    <th className="w-[30%] px-3 py-2">New counters</th>
                    <th className="px-4 py-2 text-right sm:px-5">Folders per counter</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-medium text-slate-800 sm:px-5">{r.name}</td>
                      <td className="px-3 py-2"><Meter value={r.folders} most={most('folders')} color={FOLDERS} label={`${r.name}, folders given`} /></td>
                      <td className="px-3 py-2"><Meter value={r.counters} most={most('counters')} color={COUNTERS} label={`${r.name}, new counters`} /></td>
                      <td className="px-4 py-2 text-right tabular-nums text-slate-600 sm:px-5">{perCounter(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shown.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-slate-400">No folders given and no counters added in this period.</p>}
            </div>
            {!salesman && active.length > 0 && idle.length > 0 && (
              <p className="border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500 sm:px-5">Neither in this period: {idle.map((r) => r.name).join(', ')}</p>
            )}
          </div>

          <ChartFrame
            title="Over time"
            subtitle={`Folders given and counters added ${perUnit(unitOf(data))}${salesman ? ` — ${salesman.name}` : ''}`}
            pdfDetails={[`Period: ${periodText(months)}`]}
            pdfTables={() => {
              const f = points('monthlyFolders');
              const c = points('monthlyCounters');
              return [{ head: [['', 'Folders given', 'New counters']], body: data.months.map((m, i) => [m.span, num(f[i].value), num(c[i].value)]) }];
            }}
          >
            {(expanded) => (
              <div className={expanded ? 'flex min-h-0 flex-1 flex-col gap-4' : 'grid gap-5 lg:grid-cols-2'}>
                <Trend title="Folders given" color={FOLDERS} points={points('monthlyFolders')} expanded={expanded} />
                <Trend title="New counters" color={COUNTERS} points={points('monthlyCounters')} expanded={expanded} />
              </div>
            )}
          </ChartFrame>

          <div className="srf-card overflow-hidden">
            <div className="px-4 pt-4 sm:px-5">
              <h3 className="font-display text-sm font-bold text-slate-900">The new counters</h3>
              <p className="text-[11px] text-slate-400">
                Newest first · click one for its sales and folders
                {data.customerCount > data.customers.length && ` · the latest ${num(data.customers.length)} of ${num(data.customerCount)} are listed`}
              </p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-max text-left text-[12px]">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 sm:px-5">Added on</th>
                    <th className="px-3 py-2">Counter</th>
                    <th className="px-3 py-2">Salesman</th>
                    <th className="px-4 py-2 text-right sm:px-5" title="Shade cards this customer has been given, all time">Folders given</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {listed.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => navigate(`/branch-manager/customers/view?customer=${c.id}&period=${months}`)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="whitespace-nowrap px-4 py-2 text-slate-500 sm:px-5">{day(c.createdAt)}</td>
                      <td className="px-3 py-2 font-medium text-slate-800">{c.name} <span className="font-normal text-slate-400">{c.phone}</span></td>
                      <td className={`px-3 py-2 ${c.salesman ? 'text-slate-600' : 'italic text-slate-400'}`}>{c.salesman || 'Not assigned'}</td>
                      <td className="px-4 py-2 text-right font-semibold tabular-nums text-slate-900 sm:px-5">{num(c.folders)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {customers.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-slate-400">No counters added in this period.</p>}
            </div>
            {customers.length > PAGE && (
              <div className="border-t border-slate-100 px-4 py-2.5 text-center">
                <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-semibold text-indigo-600 hover:text-indigo-500">
                  {showAll ? 'Show fewer' : `Show all ${num(customers.length)}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default BranchNewCounters;
