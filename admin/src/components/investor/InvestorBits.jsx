import React, { useEffect, useRef } from 'react';
import { CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react';
import { fyChoices, fyOf } from '../../utils/financialYear';
import { PRESETS, parsePeriod, makePeriod, stepPeriod, zoomStep, spanLabel, useMonths } from './salesReport';

// The period buttons every investor report shares, one click each, as on a
// stock chart: 1W (a week, by day) · 1M (a month, by week) · 3M (by month) ·
// Q (a financial year, by quarter) · 1Y (a financial year, by month) — then
// ‹ › to step to the span before or after. Clicking the picked button again
// comes back to the latest span. `months` is the period string ("1w", "3m-1").
export const PeriodTabs = ({ months, onChange }) => {
  const p = parsePeriod(months) || { preset: '3m', offset: 0 };
  const arrow = 'flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-30';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="hidden items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 sm:inline-flex">
        <CalendarRange className="h-3.5 w-3.5" /> Period
      </span>
      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-semibold" role="group" aria-label="Period">
        {PRESETS.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => onChange(makePeriod(x.id))}
            aria-pressed={p.preset === x.id}
            title={x.title}
            className={`min-w-[2.5rem] rounded-md px-2.5 py-1 ${
              p.preset === x.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white" role="group" aria-label="Step through periods">
        <button type="button" className={arrow} onClick={() => onChange(stepPeriod(months, -1))} aria-label="Earlier period" title="Earlier">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-[7.5rem] px-1 text-center text-[12px] font-semibold tabular-nums text-slate-700" aria-live="polite">
          {spanLabel(makePeriod(p.preset, p.offset))}
        </span>
        <button
          type="button"
          className={arrow}
          onClick={() => onChange(stepPeriod(months, 1))}
          disabled={p.offset === 0}
          aria-label="Later period"
          title="Later"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

// Wraps a chart so the page's period moves with gestures, as on a stock chart:
//   swipe sideways (touch) or scroll sideways (trackpad) — the span before /
//   after; pinch (touch or trackpad) or Ctrl + wheel — zoom out to a bigger
//   preset (1W → 1M → 3M → Q → 1Y) or in to a smaller one.
// Plain vertical scrolling is left to the page.
const SWIPE_PX = 60;
const WHEEL_STEP = 120;
const COOLDOWN_MS = 450;
export const PeriodGestures = ({ children, className = '' }) => {
  const [period, setPeriod] = useMonths();
  const ref = useRef(null);
  // The handlers read the latest period without re-binding
  const live = useRef({ period, setPeriod });
  useEffect(() => {
    live.current = { period, setPeriod };
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let lastMove = 0;
    let sideways = 0;
    let zoom = 0;
    const go = (next) => {
      const now = Date.now();
      if (!next || now - lastMove < COOLDOWN_MS) return;
      lastMove = now;
      if (next !== live.current.period) live.current.setPeriod(next);
    };
    const step = (s) => go(stepPeriod(live.current.period, s));
    const zoomBy = (s) => go(zoomStep(live.current.period, s));

    // Trackpad: a pinch arrives as a wheel with ctrlKey; a sideways scroll as deltaX
    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoom += e.deltaY;
        if (Math.abs(zoom) >= (e.ctrlKey ? 40 : WHEEL_STEP)) {
          zoomBy(zoom > 0 ? 1 : -1);
          zoom = 0;
        }
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        sideways += e.deltaX;
        if (Math.abs(sideways) >= WHEEL_STEP) {
          // Scrolling right moves on in time, left back
          step(sideways > 0 ? 1 : -1);
          sideways = 0;
        }
      }
    };

    // Touch: one finger swipes, two pinch
    let touch = null;
    const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e) => {
      if (e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, pinch: null };
      else if (e.touches.length === 2) touch = { pinch: spread(e.touches) };
    };
    const onTouchMove = (e) => {
      if (touch?.pinch && e.touches.length === 2) {
        e.preventDefault();
        const ratio = spread(e.touches) / touch.pinch;
        if (ratio > 1.3 || ratio < 0.77) {
          // Fingers apart zooms in to a smaller span
          zoomBy(ratio > 1 ? -1 : 1);
          touch = { pinch: spread(e.touches) };
        }
      }
    };
    const onTouchEnd = (e) => {
      if (touch && !touch.pinch && e.changedTouches.length) {
        const dx = e.changedTouches[0].clientX - touch.x;
        const dy = e.changedTouches[0].clientY - touch.y;
        // Dragging the chart right brings in what came before
        if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx > 0 ? -1 : 1);
      }
      if (!e.touches.length) touch = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  // pan-y: the browser keeps vertical page scrolling; sideways swipes and
  // pinches come to the handlers above
  return (
    <div ref={ref} className={className} style={{ touchAction: 'pan-y' }}>
      {children}
    </div>
  );
};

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
