import React, { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import api from '../../utils/api';
import { useLiveTick } from '../../utils/live';
import PdfButton from '../PdfButton';
import { downloadReportPdf } from '../../utils/reportPdf';
import { categoryLabel } from '../../utils/categorySales';
import { num } from './salesReport';

// Today, this week (Monday on) and this month, category by category — the
// same billed-less-returns pieces the monthly graphs draw, at the top of the
// salesman reports and their PDFs. Not tied to the page's period picker.

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (ymd) => {
  const [, m, d] = (ymd || '').split('-').map(Number);
  return m ? `${d} ${MONTH_SHORT[m - 1]}` : '';
};
const spanOf = (p) => (p.from === p.to ? dayLabel(p.to) : `${dayLabel(p.from)} – ${dayLabel(p.to)}`);
const hasSales = (r) => r.today || r.week || r.month;

// GET /orders/stats/sales-snapshot — salesman: an id, 'unassigned', or '' for
// every salesman together
export const useSalesSnapshot = (salesman = '') => {
  const tick = useLiveTick();
  const [result, setResult] = useState({ key: null, data: null, error: null });
  const key = salesman || '';

  useEffect(() => {
    let stale = false;
    api
      .get('/orders/stats/sales-snapshot', { params: key ? { salesman: key } : {} })
      .then((res) => {
        if (stale) return;
        setResult(res.data.success
          ? { key, data: res.data.data, error: null }
          : { key, data: null, error: res.data.message || 'Could not load' });
      })
      .catch((error) => {
        if (stale) return;
        console.error('Error fetching sales snapshot:', error);
        setResult((r) => ({ key, data: r.key === key ? r.data : null, error: error.response?.data?.message || 'Could not load' }));
      });
    return () => {
      stale = true;
    };
  }, [key, tick]);

  return result.key === key ? result : { key, data: null, error: null };
};

// The snapshot as a PDF table, printed above everything else in a report
export const snapshotPdfTable = (data) => {
  if (!data) return null;
  const rows = data.rows.filter(hasSales);
  return {
    lead: true,
    title: 'Today · this week · this month (pieces billed, less returns)',
    head: [['Category', ...data.periods.map((p) => `${p.label} (${spanOf(p)})`)]],
    body: rows.length
      ? rows.map((r) => [categoryLabel(r.name), ...data.periods.map((p) => num(r[p.key]))])
      : [['Nothing billed this month', ...data.periods.map(() => '-')]],
    foot: [['Total', ...data.periods.map((p) => num(data.totals[p.key]))]]
  };
};

const SalesSnapshot = ({ snapshot, who }) => {
  const { data, error } = snapshot;

  if (!data) {
    return (
      <div className="srf-card p-4 text-[13px] text-slate-400">
        {error || 'Loading today, this week and this month…'}
      </div>
    );
  }

  const rows = data.rows.filter(hasSales);
  const idle = data.rows.length - rows.length;
  const exportPdf = () =>
    downloadReportPdf({
      title: `${who} — today, this week, this month`,
      subtitle: 'Pieces billed, less completed returns, per category',
      details: [`As of ${dayLabel(data.periods[0].to)} · weeks start on Monday`],
      orientation: 'portrait',
      tables: [{ ...snapshotPdfTable(data), lead: false, title: undefined }]
    });

  return (
    <div className="srf-card overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <CalendarClock className="h-4 w-4 text-slate-400" /> Today · This week · This month
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Pieces billed, less returns, per category — {who}. Not affected by the period picker; weeks start on Monday.
          </p>
        </div>
        <PdfButton onExport={exportPdf} />
      </div>

      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100">
        {data.periods.map((p) => (
          <div key={p.key} className="min-w-0 px-3 py-3 sm:px-5">
            <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-slate-400">{p.label}</p>
            <p className="mt-1 text-xl font-bold leading-none tabular-nums text-slate-900">{num(data.totals[p.key])}</p>
            <p className="mt-1 truncate text-[11px] text-slate-400">pcs · {spanOf(p)}</p>
          </div>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-slate-400 sm:px-5">Nothing billed this month yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="srf-table">
            <thead>
              <tr>
                <th>Category</th>
                {data.periods.map((p) => (
                  <th key={p.key} className="text-right">{p.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td className="font-medium text-slate-800">{categoryLabel(r.name)}</td>
                  {data.periods.map((p) => (
                    <td
                      key={p.key}
                      className={`text-right tabular-nums ${r[p.key] ? 'text-slate-800' : 'text-slate-300'} ${r[p.key] < 0 ? '!text-rose-600' : ''}`}
                    >
                      {r[p.key] ? num(r[p.key]) : '–'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {idle > 0 && rows.length > 0 && (
        <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 sm:px-5">
          {idle} other {idle === 1 ? 'category' : 'categories'} with nothing billed this month.
        </p>
      )}
    </div>
  );
};

export default SalesSnapshot;
