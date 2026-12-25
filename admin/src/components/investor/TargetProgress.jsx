import React, { useEffect, useState } from 'react';
import { Target, ChevronRight, ArrowUpRight } from 'lucide-react';
import api from '../../utils/api';
import { useLiveTick } from '../../utils/live';
import PdfButton from '../PdfButton';
import { downloadReportPdf } from '../../utils/reportPdf';
import { categoryLabel } from '../../utils/categorySales';
import { num, thisMonthKey } from './salesReport';

// How far each sales target for a month is reached, as progress bars (the
// same idea as the app's "progress to next slab" bar). A category's target is
// the month before's net sales plus its growth % (set on Sales Targets); a
// salesman's is the same per category from their own customers, added up.
// The tick on a bar is where it should be by today, if sales came in evenly.

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (key, withYear = true) => {
  const [y, m] = (key || '').split('-').map(Number);
  return m ? `${MONTH_LONG[m - 1]}${withYear ? ` ${y}` : ''}` : '';
};
const lastMonthKey = () => {
  const d = new Date();
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, '0')}`;
};
const signed = (g) => `${g > 0 ? '+' : ''}${g}%`;

// GET /orders/stats/sales-targets
export const useSalesTargets = ({ month = '', salesman = '' } = {}) => {
  const tick = useLiveTick();
  const key = JSON.stringify({ month, salesman });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ key: null, data: null, error: null });

  useEffect(() => {
    let stale = false;
    const params = JSON.parse(key);
    for (const k of Object.keys(params)) if (!params[k]) delete params[k];
    api
      .get('/orders/stats/sales-targets', { params })
      .then((res) => {
        if (stale) return;
        setResult(res.data.success
          ? { key, data: res.data.data, error: null }
          : { key, data: null, error: res.data.message || 'Could not load' });
      })
      .catch((error) => {
        if (stale) return;
        console.error('Error fetching sales targets:', error);
        setResult((r) => ({ key, data: r.key === key ? r.data : null, error: error.response?.data?.message || 'Could not load' }));
      });
    return () => {
      stale = true;
    };
  }, [key, attempt, tick]);

  return { ...(result.key === key ? result : { data: null, error: null }), retry: () => setAttempt((n) => n + 1) };
};

// done: reached · ahead: at or past where today's pace puts it · behind ·
// missed: the month is over short of it
const TONES = {
  done: { bar: '#1baf7a', text: 'text-emerald-700' },
  ahead: { bar: '#2a78d6', text: 'text-slate-800' },
  behind: { bar: '#eda100', text: 'text-amber-700' },
  missed: { bar: '#e34948', text: 'text-rose-600' }
};
const toneOf = (reached, data) => {
  if (reached >= 100) return 'done';
  if (!data.running) return 'missed';
  return data.pace != null && reached < data.pace * 100 ? 'behind' : 'ahead';
};

const Bar = ({ reached, data, thick = false }) => {
  const tone = TONES[toneOf(reached, data)];
  return (
    <div
      className={`relative rounded-full bg-slate-100 ${thick ? 'h-2.5' : 'h-1.5'}`}
      role="progressbar"
      aria-valuenow={reached}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full"
        style={{ width: `${Math.min(100, Math.max(0, reached))}%`, backgroundColor: tone.bar }}
      />
      {data.pace != null && (
        <span
          className={`absolute w-0.5 rounded-full bg-slate-500 ${thick ? '-top-1 h-[18px]' : '-top-[3px] h-3'}`}
          style={{ left: `calc(${data.pace * 100}% - 1px)` }}
          title={`Where it should be by today — day ${data.day} of ${data.days}`}
        />
      )}
    </div>
  );
};

// One target: name, growth, sold of target, percent, and its bar
const TargetRow = ({ row, data, name, onOpen, small = false, lead = null }) => {
  const tone = TONES[toneOf(row.reached, data)];
  return (
    <div className={small ? 'py-1.5' : 'py-2'}>
      <div className="flex items-center gap-2">
        {lead}
        <span className={`min-w-0 flex-1 truncate ${small ? 'text-[12px] text-slate-600' : 'text-[13px] font-medium text-slate-800'}`}>
          {onOpen ? (
            <button type="button" onClick={onOpen} className="inline-flex max-w-full items-center gap-1 truncate hover:text-slate-950 hover:underline">
              <span className="truncate">{name}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0 text-slate-300" />
            </button>
          ) : (
            name
          )}
        </span>
        {row.growth != null && (
          <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-semibold tabular-nums text-slate-500" title="Growth aimed for">
            {signed(row.growth)}
          </span>
        )}
        <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
          {num(row.sold)} <span className="text-slate-300">/</span> {num(row.target)}
        </span>
        <span className={`w-11 shrink-0 text-right text-[12px] font-semibold tabular-nums ${tone.text}`}>{row.reached}%</span>
      </div>
      <div className="mt-1">
        <Bar reached={row.reached} data={data} />
      </div>
    </div>
  );
};

const SectionTitle = ({ children, hint }) => (
  <p className="flex items-baseline justify-between gap-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
    <span>{children}</span>
    {hint && <span className="font-normal normal-case tracking-normal">{hint}</span>}
  </p>
);

// Rows with sales but no target, named in one line under a list
const NoTarget = ({ names, what }) =>
  names.length > 0 && (
    <p className="pt-1 text-[11px] text-slate-400">
      No target: {names.slice(0, 6).join(', ')}
      {names.length > 6 ? ` and ${names.length - 6} more` : ''} — {what}
    </p>
  );

const SalesmanRow = ({ s, data, onOpenSalesman }) => {
  const [open, setOpen] = useState(false);
  const cats = s.categories.filter((c) => c.target);
  return (
    <div>
      <TargetRow
        row={s}
        data={data}
        name={<span className={s.unassigned ? 'italic text-slate-500' : ''}>{s.name}</span>}
        onOpen={onOpenSalesman && !s.unassigned ? () => onOpenSalesman(s.id) : null}
        lead={
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="-ml-1 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} ${s.name}'s categories`}
            title={`${cats.length} categor${cats.length === 1 ? 'y' : 'ies'} with a target`}
          >
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
          </button>
        }
      />
      {open && (
        <div className="mb-1 ml-5 border-l border-slate-100 pl-3">
          {cats.map((c) => (
            <TargetRow key={c.name} row={c} data={data} name={categoryLabel(c.name)} small />
          ))}
        </div>
      )}
    </div>
  );
};

//   salesman: an id — that salesman's targets per category; left out, the
//             company's per category and every salesman's
//   who: the salesman's name, for the titles
const TargetProgress = ({ salesman = '', who = '', onOpenSalesman = null }) => {
  const [which, setWhich] = useState('this'); // this | last
  const month = which === 'last' ? lastMonthKey() : '';
  const { data, error, retry } = useSalesTargets({ month, salesman });

  const mine = salesman && data ? data.salesmen.find((s) => s.id === salesman) : null;
  const rows = data ? (salesman ? mine?.categories || [] : data.categories) : [];
  const total = data ? (salesman ? mine || {} : data.total) : {};
  const aimed = rows.filter((r) => r.target);
  const unaimed = rows.filter((r) => !r.target && r.sold).map((r) => categoryLabel(r.name));
  const people = data && !salesman ? data.salesmen.filter((s) => s.target) : [];
  const idlePeople = data && !salesman ? data.salesmen.filter((s) => !s.target && (s.sold || s.before) && !s.unassigned).map((s) => s.name) : [];

  const monthLabel = data ? monthName(data.month.key) : which === 'last' ? monthName(lastMonthKey()) : monthName(thisMonthKey());
  const beforeLabel = data ? monthName(data.before.key, false) : 'last month';
  const left = total.target ? Math.max(0, total.target - total.sold) : 0;
  const daysLeft = data?.running ? data.days - data.day + 1 : 0;

  const exportPdf = () => {
    const head = [['Category', 'Growth', `Sold ${beforeLabel}`, 'Target', 'Sold', 'Reached']];
    const body = (list) => list.map((r) => [categoryLabel(r.name), signed(r.growth), num(r.before), num(r.target), num(r.sold), `${r.reached}%`]);
    const tables = [{
      title: salesman ? `${who} — by category` : 'Company — by category',
      head,
      body: aimed.length ? body(aimed) : [['No targets this month', '', '', '', '', '']],
      foot: total.target ? [['Total', '', num(total.before), num(total.target), num(total.sold), `${total.reached}%`]] : undefined
    }];
    if (!salesman) {
      tables.push({
        title: 'Salesmen',
        head: [['Salesman', `Sold ${beforeLabel}`, 'Target', 'Sold', 'Reached']],
        body: people.map((s) => [s.name, num(s.before), num(s.target), num(s.sold), `${s.reached}%`])
      });
      tables.push({
        title: 'Salesmen — by category',
        head: [['Salesman', ...head[0]]],
        body: people.flatMap((s) => s.categories.filter((c) => c.target).map((c) => [s.name, ...body([c])[0]]))
      });
    }
    downloadReportPdf({
      title: `Sales targets — ${monthLabel}${salesman ? ` — ${who}` : ''}`,
      subtitle: `Target = ${beforeLabel}'s pieces sold (billed, less returns) plus each category's growth %`,
      details: data?.running ? [`Day ${data.day} of ${data.days} — this month is still running`] : [],
      orientation: 'portrait',
      tables
    });
  };

  return (
    <div className="srf-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
            <Target className="h-4 w-4 text-slate-400" /> Sales targets — {monthLabel}
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {salesman ? `${who}'s target` : 'Each target'} is {beforeLabel}&rsquo;s sales plus the category&rsquo;s growth %. The bar is how
            much of it is sold{data?.running ? ' so far; the tick is where it should be by today' : ''}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold" role="group" aria-label="Month">
            {[['this', 'This month'], ['last', 'Last month']].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setWhich(k)}
                aria-pressed={which === k}
                className={`rounded-md px-2.5 py-1 ${which === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {data && <PdfButton onExport={exportPdf} />}
        </div>
      </div>

      {!data ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 text-[13px] text-slate-400">
          {error ? (
            <>
              {error}
              <button type="button" className="srf-btn srf-btn-secondary" onClick={retry}>Try again</button>
            </>
          ) : (
            <div className="h-7 w-7 animate-spin rounded-full border-b-2 border-slate-500" />
          )}
        </div>
      ) : !total.target ? (
        <p className="px-5 py-10 text-center text-[13px] text-slate-400">
          No targets for {monthLabel}
          {salesman ? ` for ${who}` : ''} — set a growth % per category on Sales Targets
          {salesman ? `, and ${who} needs sales in ${beforeLabel} in those categories` : ''}.
        </p>
      ) : (
        <div className="px-4 pb-4 sm:px-5">
          {/* Headline: the whole target */}
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 pt-4">
            <div>
              <p className={`font-display text-3xl font-bold leading-none tabular-nums ${TONES[toneOf(total.reached, data)].text}`}>
                {total.reached}%
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                of {monthLabel.split(' ')[0]}&rsquo;s target reached{data.running ? ' so far' : ''}
              </p>
            </div>
            <div className="text-right text-[12px] tabular-nums text-slate-600">
              <p>
                <span className="font-semibold text-slate-900">{num(total.sold)}</span> of {num(total.target)} pcs
                <span className="text-slate-400"> · {beforeLabel} {num(total.before)}</span>
              </p>
              <p className="text-[11px] text-slate-400">
                {left === 0
                  ? 'Target reached'
                  : data.running
                    ? `${num(left)} more to go · about ${num(Math.ceil(left / daysLeft))} a day for the ${daysLeft} day${daysLeft === 1 ? '' : 's'} left`
                    : `${num(left)} short`}
              </p>
            </div>
          </div>
          <div className="mt-2.5">
            <Bar reached={total.reached} data={data} thick />
          </div>

          <div className={`mt-2 grid gap-x-8 ${salesman ? '' : 'lg:grid-cols-2'}`}>
            <div className="min-w-0">
              <SectionTitle hint={`${aimed.length} with a target`}>By category</SectionTitle>
              <div className="divide-y divide-slate-50">
                {aimed.map((r) => (
                  <TargetRow key={r.name} row={r} data={data} name={categoryLabel(r.name)} />
                ))}
              </div>
              <NoTarget names={unaimed} what={`no growth % set, or nothing sold in ${beforeLabel}`} />
            </div>
            {!salesman && (
              <div className="min-w-0">
                <SectionTitle hint="› shows a salesman's categories">By salesman</SectionTitle>
                <div className="divide-y divide-slate-50">
                  {people.map((s) => (
                    <SalesmanRow key={s.id} s={s} data={data} onOpenSalesman={onOpenSalesman} />
                  ))}
                </div>
                <NoTarget names={idlePeople} what={`nothing sold in ${beforeLabel} in a category with a growth %`} />
              </div>
            )}
          </div>

          {/* Key */}
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2.5 text-[10px] text-slate-400">
            {data.running && (
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-0.5 rounded-full bg-slate-500" /> where it should be by today (day {data.day} of {data.days})
              </span>
            )}
            {(data.running ? ['done', 'ahead', 'behind'] : ['done', 'missed']).map((k) => (
              <span key={k} className="inline-flex items-center gap-1">
                <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: TONES[k].bar }} />
                {{ done: 'reached', ahead: 'on pace', behind: 'behind pace', missed: 'missed' }[k]}
              </span>
            ))}
          </p>
        </div>
      )}
    </div>
  );
};

export default TargetProgress;
