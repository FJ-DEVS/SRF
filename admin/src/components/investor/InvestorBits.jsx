import React from 'react';
import { CalendarRange } from 'lucide-react';
import { fyChoices, fyOf } from '../../utils/financialYear';
import { PRESETS } from './salesReport';

// The period buttons every investor report shares, one click each, as on a
// stock chart: 1W (days) · 1M (weeks) · 3M (months) · Q (this financial
// year's quarters) · 1Y (financial years). `months` is the period string —
// one of the PRESETS ids.
export const PeriodTabs = ({ months, onChange }) => (
  <div className="flex items-center gap-2">
    <span className="hidden items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 sm:inline-flex">
      <CalendarRange className="h-3.5 w-3.5" /> Period
    </span>
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-semibold" role="group" aria-label="Period">
      {PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onChange(p.id)}
          aria-pressed={months === p.id}
          title={p.title}
          className={`min-w-[2.5rem] rounded-md px-2.5 py-1 ${
            months === p.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
  </div>
);

// The financial-year period select the admin's Closing Stock page uses: a
// financial year, then the whole of it or one quarter (Q1 Apr – Jun … Q4
// Jan – Mar). `months` is the period string — fy2026 or fy2026q1; anything
// else shows this year.
export const RangeSelect = ({ months, onChange }) => {
  const match = /^fy(\d{4})(?:q([1-4]))?$/.exec(months || '');
  const fy = match ? Number(match[1]) : fyOf();
  const q = match?.[2] || '';
  const years = fyChoices();
  const year = years.find((y) => y.fy === fy) || { fy, label: `FY ${fy}`, quarters: [] };
  const choices = years.some((y) => y.fy === fy) ? years : [year, ...years];
  // A new year keeps the quarter picked when that quarter has begun
  const pickYear = (next) => {
    const nextYear = choices.find((y) => y.fy === Number(next));
    const keep = q && nextYear?.quarters.some((qt) => String(qt.q) === q);
    onChange(`fy${next}${keep ? `q${q}` : ''}`);
  };
  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <CalendarRange className="h-3.5 w-3.5" /> Period
      </span>
      <select value={fy} onChange={(e) => pickYear(e.target.value)} aria-label="Financial year">
        {choices.map((y) => (
          <option key={y.fy} value={y.fy}>
            {y.label}
          </option>
        ))}
      </select>
      <select value={q} onChange={(e) => onChange(`fy${fy}${e.target.value ? `q${e.target.value}` : ''}`)} aria-label="Quarter">
        <option value="">Full year</option>
        {year.quarters.map((qt) => (
          <option key={qt.q} value={qt.q}>
            {qt.label} ({qt.span})
          </option>
        ))}
      </select>
    </div>
  );
};

// A row of headline figures: [{ label, value, hint? }]
export const StatTiles = ({ tiles }) => (
  <div className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${tiles.length >= 4 ? 'lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
    {tiles.map((t) => (
      <div key={t.label} className="srf-card min-w-0 p-3.5">
        <p className="truncate text-xl font-bold leading-none text-slate-900">{t.value}</p>
        <p className="mt-1 truncate text-[11px] font-medium text-slate-500">
          {t.label}
          {t.hint && <span className="text-slate-400"> · {t.hint}</span>}
        </p>
      </div>
    ))}
  </div>
);

// The filter row above a report's charts
export const FilterRow = ({ children }) => (
  <div className="srf-toolbar !flex-row flex-wrap items-center gap-3">{children}</div>
);
