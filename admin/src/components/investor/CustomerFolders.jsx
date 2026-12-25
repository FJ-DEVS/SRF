import React from 'react';
import { num } from './salesReport';
import { useReport } from './useReport';
import ReportState from './ReportState';
import PdfButton from '../PdfButton';
import { downloadReportPdf } from '../../utils/reportPdf';
import { SHADE_CARD_STATUS, cardsLine } from '../../utils/shadeCards';

const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// Which shade cards (folders) one customer has been given, and how many
const CustomerFolders = ({ customer, name }) => {
  const { data, error, loading, retry } = useReport(`/branch-reports/customer-folders/${customer}`);
  if (!data || loading) return <ReportState error={error} retry={retry} />;

  const exportPdf = () =>
    downloadReportPdf({
      title: `${name} — shade cards given`,
      subtitle: 'All time, cancelled orders not counted',
      orientation: 'portrait',
      tables: [
        {
          title: 'By shade card',
          head: [['Shade card', 'Given', 'Orders', 'Last given']],
          body: data.cards.map((c) => [c.name, num(c.quantity), num(c.orders), day(c.lastAt)]),
          foot: [['Total', num(data.total), num(data.orders.length), '']]
        },
        {
          title: 'Orders',
          head: [['Date', 'Order', 'Salesman', 'Shade cards', 'Total', 'Status']],
          body: data.orders.map((o) => [day(o.createdAt), o.orderNumber, o.salesman, cardsLine(o), num(o.totalQuantity), SHADE_CARD_STATUS[o.status]?.label || o.status])
        }
      ]
    });

  return (
    <div className="srf-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div>
          <h3 className="font-display text-sm font-bold text-slate-900">Shade cards given</h3>
          <p className="text-[11px] text-slate-400">
            {num(data.total)} in {num(data.orders.length)} order{data.orders.length === 1 ? '' : 's'} · all time, whatever period is picked above
          </p>
        </div>
        {data.orders.length > 0 && <PdfButton onExport={exportPdf} />}
      </div>
      {data.orders.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-slate-400">No shade cards given to this customer yet.</p>
      ) : (
        <div className="mt-3 grid border-t border-slate-100 lg:grid-cols-5">
          <div className="overflow-x-auto lg:col-span-2 lg:border-r lg:border-slate-100">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2 sm:px-5">Shade card</th>
                  <th className="px-3 py-2 text-right">Given</th>
                  <th className="px-4 py-2 text-right">Last given</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.cards.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium text-slate-800 sm:px-5">{c.name}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{num(c.quantity)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-slate-500">{day(c.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 lg:col-span-3 lg:border-t-0">
            {data.orders.map((o) => (
              <li key={o.id} className="flex items-start gap-3 px-4 py-2.5 text-[12px] sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-800">{cardsLine(o)}</p>
                  <p className="text-[11px] text-slate-400">{day(o.createdAt)} · {o.orderNumber} · {o.salesman}</p>
                </div>
                <span className={`srf-badge shrink-0 !normal-case ${SHADE_CARD_STATUS[o.status]?.badge || ''}`}>
                  {SHADE_CARD_STATUS[o.status]?.label || o.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default CustomerFolders;
