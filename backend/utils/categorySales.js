const Order = require('../models/Order');

// Monthly pieces sold, for the dashboard's category sales chart, the
// per-category salesman breakdown behind it and a customer's own chart.
//
// Only billed sales count: sell orders now "billed" or "delivered", in the
// month they were billed (orders billed before the bill date was kept fall
// back to the month they were placed). A completed return takes its pieces
// off in the month it was recorded — so a return shows on the chart when it
// comes in — provided the order it came back from is itself counted. An item
// counts under the category it is in today.

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RANGE_CHOICES = [3, 6, 12, 24];
const DEFAULT_RANGE = 12;
const BILLED_STATUSES = ['billed', 'delivered'];

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const MAX_SPAN = 36;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const parseMonth = (value) => {
  const m = MONTH_RE.exec(typeof value === 'string' ? value : '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : null;
};

// The months a report covers, oldest first. Either the last `count` calendar
// months, this one included, or — given `from` and `to` as "YYYY-MM", both
// included, as for a financial-year quarter — that span, cut off at this
// month (later months have nothing yet) and at MAX_SPAN months.
const monthWindow = (rawCount, rawFrom, rawTo) => {
  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  let first;
  let count;
  const from = parseMonth(rawFrom);
  const to = parseMonth(rawTo);
  if (from && to && from <= to) {
    const last = to > thisMonth ? (from > thisMonth ? from : thisMonth) : to;
    count = Math.min(MAX_SPAN, (last.getFullYear() - from.getFullYear()) * 12 + last.getMonth() - from.getMonth() + 1);
    first = from;
  } else {
    count = RANGE_CHOICES.includes(Number(rawCount)) ? Number(rawCount) : DEFAULT_RANGE;
    first = new Date(now.getFullYear(), now.getMonth() - (count - 1), 1);
  }
  const months = Array.from({ length: count }, (_, i) => {
    const start = new Date(first.getFullYear(), first.getMonth() + i, 1);
    const label = start.getMonth() === 0 || i === 0
      ? `${MONTH_SHORT[start.getMonth()]} ${start.getFullYear()}`
      : MONTH_SHORT[start.getMonth()];
    const key = monthKey(start);
    return {
      key,
      label,
      span: `${MONTH_SHORT[start.getMonth()]} ${start.getFullYear()}`,
      start,
      end: new Date(start.getFullYear(), start.getMonth() + 1, 1),
      closing: key,
      monthCount: 1
    };
  });
  const last = months[months.length - 1].start;
  return {
    months,
    start: months[0].start,
    end: new Date(last.getFullYear(), last.getMonth() + 1, 1)
  };
};

// ---------------------------------------------------------------------------
// Period presets — the one-click 1W · 1M · 3M · Q · 1Y buttons on the
// investor reports. Each is one calendar span, cut into buckets:
//   1w   a week, Monday to Sunday, day by day
//   1m   a calendar month, week by week (weeks start Monday, cut at the
//        month's ends: 1–6 Dec, 7–13 Dec … 28–31 Dec)
//   3m   three months ending this month, month by month
//   q    a financial year, quarter by quarter (Q1 Apr – Jun …)
//   1y   a financial year, month by month (Apr … Mar)
// `offset` steps back that many spans: 1w with offset 1 is last week, 3m
// with offset 1 the three months before these, q / 1y with offset 1 last
// financial year. Buckets that haven't begun are left out.
// Days and weeks follow India's calendar; months, quarters and years the
// same calendar the month charts always used.
// ---------------------------------------------------------------------------
const PERIODS = ['1w', '1m', '3m', 'q', '1y'];
const UNIT_OF = { '1w': 'day', '1m': 'week', '3m': 'month', q: 'quarter', '1y': 'month' };
const MAX_OFFSET = 600;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const QUARTER_SPANS = ['Apr – Jun', 'Jul – Sep', 'Oct – Dec', 'Jan – Mar'];

// India's calendar day of a moment, as UTC midnight of that date (for date sums)
const istDay = (date = new Date()) => {
  const t = new Date(date.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
};
// Midnight in India at the start of such a day
const istStart = (day) => new Date(day.getTime() - IST_OFFSET_MS);
const addDays = (day, n) => new Date(day.getTime() + n * DAY_MS);
const dayText = (day) => `${day.getUTCDate()} ${MONTH_SHORT[day.getUTCMonth()]}`;
const istMonthKeyOf = (day) => `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}`;
const fyOf = (d) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyText = (fy) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;

// Day-sized buckets [{ first, next }] (next: the day after the bucket) as
// buckets. Stock is only known at month ends, and now: a bucket holding
// today reads today's stock, one ending a month that month's closing stock.
const dayBuckets = (spans, today, keyPrefix, name) =>
  spans
    .filter(({ first }) => first <= today)
    .map(({ first, next }) => {
      const last = addDays(next, -1);
      let closing = null;
      if (first <= today && today < next) closing = istMonthKeyOf(today);
      else if (next.getUTCDate() === 1) closing = istMonthKeyOf(last);
      return {
        key: `${keyPrefix}${first.toISOString().slice(0, 10)}`,
        ...name(first, last),
        start: istStart(first),
        end: istStart(next),
        closing,
        monthCount: null
      };
    });

// Buckets of `size` months from each start — quarters — cut off at this
// month (later buckets have nothing yet)
const monthBuckets = (starts, size, name) => {
  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return starts
    .filter((start) => start <= thisMonth)
    .map((start, i) => {
      const end = new Date(start.getFullYear(), start.getMonth() + size, 1);
      const lastMonth = new Date(end.getFullYear(), end.getMonth() - 1, 1);
      return {
        ...name(start, i),
        start,
        end,
        // The month whose closing stock ends the bucket — this month while it runs
        closing: monthKey(lastMonth > thisMonth ? thisMonth : lastMonth),
        monthCount: size
      };
    });
};

const presetBuckets = (period, offset) => {
  const now = new Date();
  const today = istDay(now);
  if (period === '1w') {
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7) - 7 * offset);
    return dayBuckets(
      Array.from({ length: 7 }, (_, i) => ({ first: addDays(monday, i), next: addDays(monday, i + 1) })),
      today,
      'd',
      (first) => ({
        label: `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(first.getUTCDay() + 6) % 7]} ${first.getUTCDate()}`,
        span: `${dayText(first)} ${first.getUTCFullYear()}`
      })
    );
  }
  if (period === '1m') {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, 1));
    const monthEnd = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1));
    const spans = [];
    for (let day = first; day < monthEnd; ) {
      const nextMonday = addDays(day, 7 - ((day.getUTCDay() + 6) % 7));
      const next = nextMonday < monthEnd ? nextMonday : monthEnd;
      spans.push({ first: day, next });
      day = next;
    }
    return dayBuckets(spans, today, 'w', (a, b) => {
      const label = a.getTime() === b.getTime() ? dayText(a) : `${a.getUTCDate()}–${dayText(b)}`;
      return { label, span: `${label} ${b.getUTCFullYear()}` };
    });
  }
  if (period === 'q') {
    const fy = fyOf(now) - offset;
    return monthBuckets(
      [0, 1, 2, 3].map((i) => new Date(fy, 3 + i * 3, 1)),
      3,
      (start, i) => ({ key: `fy${fy}q${i + 1}`, label: `Q${i + 1}`, span: `Q${i + 1} ${fyText(fy)} (${QUARTER_SPANS[i]})` })
    );
  }
  if (period === '1y') {
    const fy = fyOf(now) - offset;
    return monthWindow(null, `${fy}-04`, `${fy + 1}-03`).months;
  }
  // 3m
  const last = new Date(now.getFullYear(), now.getMonth() - 3 * offset, 1);
  const first = new Date(last.getFullYear(), last.getMonth() - 2, 1);
  return monthWindow(null, monthKey(first), monthKey(last)).months;
};

// The window a report covers, from its query: a preset `period` (with an
// `offset` back in time), else the older months= / from=&to= month window.
// { unit, months: buckets, start, end } — each bucket { key, label, span,
// start, end, closing, monthCount }.
const periodWindow = (query = {}) => {
  if (PERIODS.includes(query.period)) {
    const offset = Math.min(MAX_OFFSET, Math.max(0, parseInt(query.offset, 10) || 0));
    const months = presetBuckets(query.period, offset);
    return {
      period: query.period,
      offset,
      unit: UNIT_OF[query.period],
      months,
      start: months[0].start,
      end: months[months.length - 1].end
    };
  }
  return { period: null, offset: 0, unit: 'month', ...monthWindow(query.months, query.from, query.to) };
};

// Which bucket a moment falls in: its index, or -1
const bucketIndexer = (buckets) => (at) => {
  const t = new Date(at).getTime();
  for (let i = buckets.length - 1; i >= 0; i--) {
    if (t >= buckets[i].start.getTime() && t < buckets[i].end.getTime()) return i;
  }
  return -1;
};

// What a client is sent of each bucket
const bucketsOut = (buckets) => buckets.map(({ key, label, span, monthCount }) => ({ key, label, span, monthCount }));

const customerOf = (order) =>
  order.customerModel === 'Customer' && order.customerName && typeof order.customerName === 'object'
    ? order.customerName
    : null;

// Every billed line and every returned line in the window:
//   [{ month, at, category, customer, qty, returned }]
// `at` is when the line counts: the bill date (the order date for orders
// billed before the bill date was kept), or the day a return was recorded.
// A returned line carries a negative qty and returned: true.
//   itemIds     — only orders holding any of these items are read (the lines
//                 of other items still come back, so filter by category)
//   customerIds — only these customers' orders
//   customerFields — populate the customer with these fields; otherwise
//                 `customer` is null
const soldLines = async ({ start, end, itemIds = null, customerIds = null, customerFields = null }) => {
  const scope = {};
  if (itemIds) scope['items.item'] = { $in: itemIds };
  if (customerIds) scope.customerName = { $in: customerIds };

  const sellQuery = Order.find({
    ...scope,
    type: 'sell order',
    status: { $in: BILLED_STATUSES },
    $or: [
      { billedAt: { $gte: start, $lt: end } },
      { billedAt: null, createdAt: { $gte: start, $lt: end } }
    ]
  })
    .select('createdAt billedAt items customerName customerModel')
    .populate('items.item', 'category');
  const returnQuery = Order.find({
    ...scope,
    type: 'return order',
    status: 'completed',
    createdAt: { $gte: start, $lt: end }
  })
    .select('createdAt items customerName customerModel returnOf')
    .populate('items.item', 'category')
    .populate('returnOf', 'type status');
  if (customerFields) {
    sellQuery.populate('customerName', customerFields);
    returnQuery.populate('customerName', customerFields);
  }
  const [sells, returns] = await Promise.all([sellQuery.lean(), returnQuery.lean()]);

  const lines = [];
  for (const order of sells) {
    const at = order.billedAt || order.createdAt;
    const month = monthKey(at);
    const customer = customerOf(order);
    for (const line of order.items) {
      const qty = line.quantity || 0;
      if (qty <= 0) continue;
      lines.push({ month, at, category: line.item?.category || '', customer, qty, returned: false });
    }
  }
  for (const ret of returns) {
    // Only returns of a sale that is counted
    if (ret.returnOf?.type !== 'sell order' || !BILLED_STATUSES.includes(ret.returnOf.status)) continue;
    const at = ret.createdAt;
    const month = monthKey(at);
    const customer = customerOf(ret);
    for (const line of ret.items) {
      const qty = line.quantity || 0;
      if (qty <= 0) continue;
      lines.push({ month, at, category: line.item?.category || '', customer, qty: -qty, returned: true });
    }
  }
  return lines;
};

// Rows of { ...extra, total, returned, monthly: [net pieces per bucket] }:
// total and monthly are net of returns, returned counts the pieces that
// came back. `months` are the window's buckets — months, or the days,
// weeks, quarters or years of a period preset.
const seriesFrom = (months) => {
  const indexOf = bucketIndexer(months);
  return {
    blank: (extra) => ({ ...extra, total: 0, returned: 0, monthly: months.map(() => 0) }),
    add: (row, line) => {
      const i = indexOf(line.at);
      if (i < 0) return;
      row.monthly[i] += line.qty;
      row.total += line.qty;
      if (line.returned) row.returned -= line.qty;
    }
  };
};

module.exports = {
  RANGE_CHOICES,
  DEFAULT_RANGE,
  PERIODS,
  monthWindow,
  periodWindow,
  bucketIndexer,
  bucketsOut,
  soldLines,
  seriesFrom
};
