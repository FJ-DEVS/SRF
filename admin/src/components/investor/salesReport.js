import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../utils/api';
import { useLiveTick } from '../../utils/live';
import { RANGE_LABELS, categoryId, categoryLabel } from '../../utils/categorySales';
import { QUARTERS, fyLabel, fyOf, fyRange, quarterRange } from '../../utils/financialYear';

export const UNASSIGNED_ID = 'unassigned';
const PERIOD_KEY = 'investor.period';

// A period is one of:
//   1w | 1m | 3m | q | 1y  the one-click presets the investor reports offer
//                          (see PRESETS), each one calendar span the server
//                          cuts into days, weeks, months or quarters
//   1w-2, 3m-1 …           the same preset that many spans back: last week
//                          but one, the three months before these
//   fy2026                 a whole financial year (April 2026 – March 2027)
//   fy2026q1               one quarter of it (see utils/financialYear.js) —
//                          the admin's Closing Stock page still picks these
//   m3 | m6 | m12 | m24   the last N months — no longer offered
const PERIOD_RE = /^(?:m(3|6|12|24)|fy(\d{4})(?:q([1-4]))?|(1w|1m|3m|q|1y)(?:-(\d{1,3}))?)$/;

// The investor reports' period buttons, like a stock chart's 1W · 1M · 3M …,
// smallest span first — zooming steps along this list.
//   unit: how the server cuts the span — one chart point / table column each
export const PRESETS = [
  { id: '1w', label: '1W', unit: 'day', title: 'A week, Monday to Sunday, day by day' },
  { id: '1m', label: '1M', unit: 'week', title: 'A month, week by week (weeks start Monday)' },
  { id: '3m', label: '3M', unit: 'month', title: 'Three months, month by month' },
  { id: 'q', label: 'Q', unit: 'quarter', title: 'A financial year, quarter by quarter (Q1 Apr – Jun … Q4 Jan – Mar)' },
  { id: '1y', label: '1Y', unit: 'month', title: 'A financial year, month by month (Apr – Mar)' }
];
const presetOf = (p) => PRESETS.find((x) => x.id === p) || null;
const DEFAULT_PRESET = '3m';
const MAX_OFFSET = 600;

// This financial year, so far
export const currentPeriod = () => `fy${fyOf()}`;
const DEFAULT_PERIOD = currentPeriod();

export const isPeriod = (p) => typeof p === 'string' && PERIOD_RE.test(p);

// A preset period's parts: { preset, offset } — null for any other period
export const parsePeriod = (period) => {
  const m = isPeriod(period) ? PERIOD_RE.exec(period) : null;
  return m && m[4] ? { preset: m[4], offset: Math.min(MAX_OFFSET, Number(m[5] || 0)) } : null;
};
export const makePeriod = (preset, offset = 0) => (offset > 0 ? `${preset}-${Math.min(MAX_OFFSET, offset)}` : preset);

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// The query the server takes: { period, offset? }, { months } or { from, to } (inclusive months)
export const periodQuery = (period) => {
  const [, months, fy, q, preset, offset] = PERIOD_RE.exec(isPeriod(period) ? period : DEFAULT_PERIOD);
  if (preset) return Number(offset) > 0 ? { period: preset, offset: Number(offset) } : { period: preset };
  if (months) return { months: Number(months) };
  const { start, end } = q ? quarterRange(Number(fy), Number(q)) : fyRange(Number(fy));
  return { from: monthKey(start), to: monthKey(new Date(end.getFullYear(), end.getMonth() - 1, 1)) };
};

// --- The calendar span of a preset period (the server's, see
// backend utils/categorySales.js periodWindow) ---
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY = 24 * 60 * 60 * 1000;
const dayOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const mondayOf = (d) => {
  const x = dayOnly(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
const monthsApart = (a, b) => (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();

// { first, last } days of a preset's span, `offset` spans back from today's
export const presetSpan = (preset, offset = 0, now = new Date()) => {
  if (preset === '1w') {
    const first = mondayOf(now);
    first.setDate(first.getDate() - 7 * offset);
    return { first, last: new Date(first.getFullYear(), first.getMonth(), first.getDate() + 6) };
  }
  if (preset === '1m') {
    const first = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    return { first, last: new Date(first.getFullYear(), first.getMonth() + 1, 0) };
  }
  if (preset === '3m') {
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 3 * offset, 1);
    return {
      first: new Date(lastMonth.getFullYear(), lastMonth.getMonth() - 2, 1),
      last: new Date(lastMonth.getFullYear(), lastMonth.getMonth() + 1, 0)
    };
  }
  const fy = fyOf(now) - offset; // q, 1y
  return { first: new Date(fy, 3, 1), last: new Date(fy + 1, 2, 31) };
};

// How many spans of `preset` back the one holding `day` is
const offsetHolding = (preset, day, now = new Date()) => {
  let n;
  if (preset === '1w') n = Math.round((mondayOf(now) - mondayOf(day)) / (7 * DAY));
  else if (preset === '1m') n = monthsApart(day, now);
  else if (preset === '3m') n = Math.floor(monthsApart(day, now) / 3);
  else n = fyOf(now) - fyOf(day);
  return Math.min(MAX_OFFSET, Math.max(0, n));
};

// The period one span earlier (step -1) or later (+1); never past today's
export const stepPeriod = (period, step) => {
  const p = parsePeriod(period) || { preset: DEFAULT_PRESET, offset: 0 };
  return makePeriod(p.preset, Math.max(0, p.offset - step));
};

// Another preset, at the span holding a day of the one seen now — its
// middle when zooming out (a week's own month), its last day (today, if
// that's later) when zooming in (a year's latest quarter)
export const zoomPeriod = (period, preset, at = 'last') => {
  const p = parsePeriod(period) || { preset: DEFAULT_PRESET, offset: 0 };
  const now = new Date();
  const { first, last } = presetSpan(p.preset, p.offset, now);
  const end = last > now ? now : last;
  const day = at === 'middle' ? new Date((first.getTime() + end.getTime()) / 2) : end;
  return makePeriod(preset, offsetHolding(preset, day, now));
};
// The next preset in (step -1) or out (+1), or null at either end
export const zoomStep = (period, step) => {
  const p = parsePeriod(period) || { preset: DEFAULT_PRESET, offset: 0 };
  const i = PRESETS.findIndex((x) => x.id === p.preset) + step;
  return i >= 0 && i < PRESETS.length ? zoomPeriod(period, PRESETS[i].id, step > 0 ? 'middle' : 'last') : null;
};

const dm = (d) => `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
// The span a preset period shows, short, for its arrows: "This week",
// "23 – 29 Nov 2026", "December 2026", "Oct – Dec 2026", "FY 2026-27"
export const spanLabel = (period) => {
  const p = parsePeriod(period);
  if (!p) return periodText(period);
  const { first, last } = presetSpan(p.preset, p.offset);
  if (p.preset === '1w') {
    if (p.offset === 0) return 'This week';
    if (p.offset === 1) return 'Last week';
    return first.getMonth() === last.getMonth()
      ? `${first.getDate()} – ${dm(last)} ${last.getFullYear()}`
      : `${dm(first)} – ${dm(last)} ${last.getFullYear()}`;
  }
  if (p.preset === '1m') return `${MONTHS_LONG[first.getMonth()]} ${first.getFullYear()}`;
  if (p.preset === '3m') {
    return first.getFullYear() === last.getFullYear()
      ? `${MONTHS_SHORT[first.getMonth()]} – ${MONTHS_SHORT[last.getMonth()]} ${last.getFullYear()}`
      : `${MONTHS_SHORT[first.getMonth()]} ${first.getFullYear()} – ${MONTHS_SHORT[last.getMonth()]} ${last.getFullYear()}`;
  }
  return fyLabel(first.getFullYear());
};

// "the week of 30 Nov 2026", "December 2026", "Oct – Dec 2026",
// "FY 2026-27, quarter by quarter", "Q1 FY 2026-27 (Apr – Jun)", "FY 2026-27"
export const periodText = (period) => {
  const [, months, fy, q, preset, offset] = PERIOD_RE.exec(isPeriod(period) ? period : DEFAULT_PERIOD);
  if (preset) {
    const { first } = presetSpan(preset, Number(offset || 0));
    if (preset === '1w') return `the week of ${dm(first)} ${first.getFullYear()}`;
    if (preset === 'q') return `${fyLabel(first.getFullYear())}, quarter by quarter`;
    if (preset === '1y') return `${fyLabel(first.getFullYear())}, month by month`;
    return spanLabel(period);
  }
  if (months) return `the last ${RANGE_LABELS[months]}`;
  if (q) return `${QUARTERS[q - 1].label} ${fyLabel(Number(fy))} (${QUARTERS[q - 1].span})`;
  return fyLabel(Number(fy));
};

// What one chart point / table column of a report is: 'day', 'week',
// 'month', 'quarter' or 'year' (a financial year). Reports from before the
// presets are month by month.
export const unitOf = (data) => data?.unit || 'month';
const UNIT_NOUNS = { day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'financial year' };
export const unitNoun = (unit) => UNIT_NOUNS[unit] || 'month';
// "per month", "per quarter" …
export const perUnit = (unit) => `per ${unitNoun(unit)}`;

const storedPeriod = () => {
  try {
    const p = localStorage.getItem(PERIOD_KEY);
    return presetOf(p) ? p : DEFAULT_PRESET;
  } catch {
    return DEFAULT_PRESET;
  }
};

// The period the investor pages show — a preset, maybe stepped back — kept
// in the URL (so a link or the back button keeps it). The preset alone is
// remembered across visits, so a new visit opens on the latest span.
// Older links (?period=fy2026, ?months=12) open the remembered preset.
export const useMonths = () => {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('period');
  const period = parsePeriod(fromUrl) ? fromUrl : storedPeriod();
  const setPeriod = (value) => {
    try {
      localStorage.setItem(PERIOD_KEY, parsePeriod(value)?.preset || value);
    } catch {
      // not remembered — fine
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('months');
        next.set('period', value);
        return next;
      },
      { replace: true }
    );
  };
  return [period, setPeriod];
};

// GET /orders/stats/sales-breakdown — see the backend controller for the
// query. `query` is a plain object; undefined values are left out. Holds the
// previous result while a new one loads, so charts keep their frame.
export const useSalesBreakdown = (query) => {
  const tick = useLiveTick();
  const [attempt, setAttempt] = useState(0);
  // `months` is the page's period (see above), sent as the server reads it
  const { months: period, ...rest } = query;
  const key = JSON.stringify({ ...rest, ...periodQuery(period) });
  const ticket = `${key}#${attempt}`;
  // What the last finished request was for, and what it brought back
  const [result, setResult] = useState({ ticket: null, data: null, error: null });

  useEffect(() => {
    let stale = false;
    api
      .get('/orders/stats/sales-breakdown', { params: JSON.parse(key) })
      .then((res) => {
        if (stale) return;
        setResult((r) =>
          res.data.success
            ? { ticket, data: res.data.data, error: null }
            : { ticket, data: r.data, error: res.data.message || 'Could not load' }
        );
      })
      .catch((error) => {
        if (stale) return;
        console.error('Error fetching sales breakdown:', error);
        setResult((r) => ({ ticket, data: r.data, error: error.response?.data?.message || 'Could not load' }));
      });
    return () => {
      stale = true;
    };
  }, [key, ticket, tick]);

  return {
    data: result.data,
    error: result.ticket === ticket ? result.error : null,
    loading: result.ticket !== ticket,
    retry: () => setAttempt((n) => n + 1)
  };
};

// GET /closing-stock — each category's stock at the end of each month of the
// period (this month: the stock on hand now). Nothing is fetched until
// `enabled`, so charts that never draw stock don't ask for it.
// include: 'inventory' adds reorder level sums and today's idle stock
export const useClosingStock = (period, enabled = true, include = null) => {
  const tick = useLiveTick();
  const key = enabled ? JSON.stringify({ ...periodQuery(period), ...(include ? { include } : {}) }) : null;
  const [result, setResult] = useState({ key: null, data: null });

  useEffect(() => {
    if (!key) return undefined;
    let stale = false;
    api
      .get('/closing-stock', { params: JSON.parse(key) })
      .then((res) => {
        if (!stale) setResult({ key, data: res.data.success ? res.data.data : null });
      })
      .catch((error) => {
        if (stale) return;
        console.error('Error fetching closing stock:', error);
        // A live reload that fails leaves the figures already shown
        setResult((r) => (r.key === key ? r : { key, data: null }));
      });
    return () => {
      stale = true;
    };
  }, [key, tick]);

  // Only figures for the period asked for — never last period's
  return result.key === key ? result.data : null;
};

export const num = (n) => Number(n || 0).toLocaleString('en-IN');

// A category's sales target for month i of a breakdown: the month before's
// net sales plus the category's growth percent (2,500 at 10% → 2,750). None
// when the category has no growth set, or nothing was sold the month before.
export const targetFor = (row, i) => {
  if (row?.growth == null || i < 1) return null;
  const before = row.monthly?.[i - 1] ?? 0;
  if (before <= 0) return null;
  return Math.round(before * (1 + row.growth / 100));
};

// Months of sales a bucket holds, for figures read "per month" whatever the
// period's unit: 3 for a quarter, 12 for a year. Days and weeks: null.
export const monthsIn = (bucket) => (bucket?.monthCount == null ? (bucket?.key && /^\d{4}-\d{2}$/.test(bucket.key) ? 1 : null) : bucket.monthCount);

// "YYYY-MM" of today, as the breakdown's month keys are written
export const thisMonthKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// The rows of a sales breakdown as chart series: categories travel with a
// stand-in id for "no category", everything else by its own id
export const toSeries = (data) =>
  (data?.rows || []).map((r) =>
    data.by === 'category'
      ? { ...r, id: categoryId(r.name), label: categoryLabel(r.name), raw: r.name }
      : { ...r, label: r.name, raw: r.id }
  );
