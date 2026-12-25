const mongoose = require('mongoose');
const Category = require('../models/Category');
const Item = require('../models/Item');
const Salesman = require('../models/Salesman');
const Customer = require('../models/Customer');
const {
  RANGE_CHOICES,
  PERIODS,
  monthWindow,
  periodWindow,
  bucketIndexer,
  bucketsOut,
  soldLines,
  seriesFrom
} = require('../utils/categorySales');

// What counts — billed sales, less completed returns in the month they came
// back — is set out in utils/categorySales.js.
//
// Salesmen here are always the salesman a customer is assigned to today, not
// whoever keyed the order in: a customer's own app orders and orders the
// office placed count for their salesman too. Customers with nobody assigned
// (or assigned to a salesman since deleted) make up the "unassigned" row.

const BY = ['category', 'salesman', 'customer'];
const UNASSIGNED = 'unassigned';
const DELETED_CUSTOMER = 'deleted';

const active = (row) => row.total !== 0 || row.returned > 0;
const byTotal = (a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name));
const isId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

// GET /orders/stats/sales-breakdown — admin, investor
//   by=category|salesman|customer   what each row (chart line) is
//   months=3|6|12|24                how far back, this month included
//   from=YYYY-MM&to=YYYY-MM         or an exact span, both months included —
//                                   a financial-year quarter, say
//   period=1w|1m|3m|q|1y            or a preset cut into days, weeks, months,
//                                   quarters or financial years — wins over
//                                   the two above (see utils periodWindow)
//   category=Name                  only that category ('' = no category)
//   salesman=<id>|unassigned        only that salesman's assigned customers
//   customer=<id>                   only that customer
// Rows: { id, name, total, returned, monthly } — monthly is net pieces per
// month in window order. Category rows list every category when nothing
// narrows them, so a picker can offer any; salesman rows list every
// salesman; customer rows only customers with something in the window.
exports.getSalesBreakdown = async (req, res) => {
  try {
    const by = BY.includes(req.query.by) ? req.query.by : 'category';
    const { months, start, end, unit, period } = periodWindow(req.query);
    const hasCategory = typeof req.query.category === 'string';
    const category = hasCategory ? req.query.category.trim() : null;
    const salesmanParam = typeof req.query.salesman === 'string' ? req.query.salesman : '';
    const customerParam = typeof req.query.customer === 'string' ? req.query.customer : '';

    if (salesmanParam && salesmanParam !== UNASSIGNED && !isId(salesmanParam)) {
      return res.status(400).json({ success: false, message: 'Invalid salesman' });
    }
    if (customerParam && !isId(customerParam)) {
      return res.status(400).json({ success: false, message: 'Invalid customer' });
    }

    const [categories, salesmen] = await Promise.all([
      Category.find().select('name growthTarget').sort({ createdAt: 1, _id: 1 }).lean(),
      Salesman.find().select('name').sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).lean()
    ]);
    const salesmanById = new Map(salesmen.map((s) => [String(s._id), s]));

    // The filters, resolved
    let customer = null;
    if (customerParam) {
      customer = await Customer.findById(customerParam).select('name assignedSalesman').lean();
      if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    }
    let salesman = null;
    if (salesmanParam === UNASSIGNED) {
      salesman = { id: UNASSIGNED, name: 'No assigned salesman' };
    } else if (salesmanParam) {
      const found = salesmanById.get(salesmanParam);
      if (!found) return res.status(404).json({ success: false, message: 'Salesman not found' });
      salesman = { id: salesmanParam, name: found.name };
    }

    // Narrow what is read where the database can
    let customerIds = customer ? [customer._id] : null;
    if (salesman && salesman.id !== UNASSIGNED) {
      const assigned = await Customer.find({ assignedSalesman: salesman.id }).select('_id').lean();
      const ids = assigned.map((c) => String(c._id));
      customerIds = customerIds ? customerIds.filter((id) => ids.includes(String(id))) : assigned.map((c) => c._id);
    }
    let itemIds = null;
    if (hasCategory && category) {
      itemIds = (await Item.find({ category }).select('_id').lean()).map((it) => it._id);
    }

    // The salesman a line's customer is assigned to, if that salesman exists
    const salesmanOf = (line) => {
      const id = line.customer?.assignedSalesman ? String(line.customer.assignedSalesman) : null;
      return id && salesmanById.has(id) ? id : UNASSIGNED;
    };

    let lines = [];
    const nothingToRead = (customerIds && customerIds.length === 0) || (itemIds && itemIds.length === 0);
    if (!nothingToRead) {
      lines = await soldLines({ start, end, itemIds, customerIds, customerFields: 'name assignedSalesman' });
      lines = lines.filter(
        (line) =>
          (!hasCategory || line.category === category) &&
          (!salesman || salesman.id !== UNASSIGNED || salesmanOf(line) === UNASSIGNED)
      );
    }

    const { blank, add } = seriesFrom(months);
    let rows;
    if (by === 'category') {
      const narrowed = Boolean(customer || salesman);
      // growth: the category's monthly sales growth target in percent, or null
      const map = new Map(categories.map((c) => [c.name, blank({ id: c.name, name: c.name, known: true, growth: c.growthTarget ?? null })]));
      for (const line of lines) {
        if (!map.has(line.category)) map.set(line.category, blank({ id: line.category, name: line.category, known: false, growth: null }));
        add(map.get(line.category), line);
      }
      rows = [...map.values()].filter((r) => (!narrowed && r.known) || active(r));
    } else if (by === 'salesman') {
      const map = new Map(salesmen.map((s) => [String(s._id), blank({ id: String(s._id), name: s.name })]));
      const unassigned = blank({ id: UNASSIGNED, name: 'No assigned salesman', unassigned: true });
      for (const line of lines) {
        const id = salesmanOf(line);
        add(id === UNASSIGNED ? unassigned : map.get(id), line);
      }
      rows = [...map.values()];
      if (active(unassigned)) rows.push(unassigned);
    } else {
      const map = new Map();
      for (const line of lines) {
        const id = line.customer?._id ? String(line.customer._id) : DELETED_CUSTOMER;
        if (!map.has(id)) {
          const assignedTo = id === DELETED_CUSTOMER ? UNASSIGNED : salesmanOf(line);
          map.set(id, blank({
            id,
            name: id === DELETED_CUSTOMER ? 'Deleted customers' : line.customer.name,
            salesman: assignedTo === UNASSIGNED ? null : salesmanById.get(assignedTo).name
          }));
        }
        add(map.get(id), line);
      }
      rows = [...map.values()];
    }
    rows.sort(byTotal);

    const indexOf = bucketIndexer(months);
    const inWindow = lines.filter((l) => indexOf(l.at) >= 0);
    res.status(200).json({
      success: true,
      data: {
        by,
        unit,
        period,
        months: bucketsOut(months),
        ranges: RANGE_CHOICES,
        periods: PERIODS,
        rows,
        total: inWindow.reduce((sum, l) => sum + l.qty, 0),
        returned: inWindow.reduce((sum, l) => sum + (l.returned ? -l.qty : 0), 0),
        filters: {
          category: hasCategory ? category : null,
          salesman,
          customer: customer && {
            id: String(customer._id),
            name: customer.name,
            salesman: customer.assignedSalesman && salesmanById.get(String(customer.assignedSalesman))?.name || null
          }
        }
      }
    });
  } catch (error) {
    console.error('Get sales breakdown error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// Day boundaries for the snapshot are India's, whatever zone the server runs in
const IST_OFFSET_MS = 330 * 60 * 1000;
const istToday = () => {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
    .format(new Date())
    .split('-')
    .map(Number);
  return { y, m, d };
};
// Midnight in India on that calendar day (days may run past the month's
// ends — Date.UTC carries them over)
const istMidnight = (y, m, d) => new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
const ymd = ({ y, m, d }) => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.toISOString().slice(0, 10);
};

// GET /orders/stats/sales-snapshot — admin, investor
//   salesman=<id>|unassigned   only that salesman's assigned customers;
//                              left out, every salesman together
// Net pieces per category for today, this week (Monday on) and this month,
// counted as the monthly graphs count them: billed sales less completed
// returns, on the day they were billed / came back.
// Rows: { name, today, week, month } — every category, then any category no
// longer on the list that still sold something; totals: the same three sums.
// GET /orders/salesman/sales-snapshot — a salesman, in the mobile app: always
// their own sales, whatever `salesman` says
exports.getSalesSnapshot = async (req, res) => {
  try {
    const salesmanParam = req.user?.role === 'salesman'
      ? String(req.user.id)
      : typeof req.query.salesman === 'string' ? req.query.salesman : '';
    if (salesmanParam && salesmanParam !== UNASSIGNED && !isId(salesmanParam)) {
      return res.status(400).json({ success: false, message: 'Invalid salesman' });
    }

    const { y, m, d } = istToday();
    const mondayOffset = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
    const periods = [
      { key: 'today', label: 'Today', from: { y, m, d } },
      { key: 'week', label: 'This week', from: { y, m, d: d - mondayOffset } },
      { key: 'month', label: 'This month', from: { y, m, d: 1 } }
    ].map((p) => ({ ...p, start: istMidnight(p.from.y, p.from.m, p.from.d), from: ymd(p.from) }));
    const start = new Date(Math.min(...periods.map((p) => p.start.getTime())));
    const end = istMidnight(y, m, d + 1);

    const [categories, salesmen] = await Promise.all([
      Category.find().select('name').sort({ createdAt: 1, _id: 1 }).lean(),
      Salesman.find().select('name').lean()
    ]);
    const salesmanIds = new Set(salesmen.map((s) => String(s._id)));

    let salesman = null;
    let customerIds = null;
    if (salesmanParam === UNASSIGNED) {
      salesman = { id: UNASSIGNED, name: 'No assigned salesman' };
    } else if (salesmanParam) {
      const found = salesmen.find((s) => String(s._id) === salesmanParam);
      if (!found) return res.status(404).json({ success: false, message: 'Salesman not found' });
      salesman = { id: salesmanParam, name: found.name };
      customerIds = (await Customer.find({ assignedSalesman: salesmanParam }).select('_id').lean()).map((c) => c._id);
    }

    let lines = [];
    if (!customerIds || customerIds.length) {
      lines = await soldLines({
        start,
        end,
        customerIds,
        customerFields: salesman?.id === UNASSIGNED ? 'assignedSalesman' : null
      });
      if (salesman?.id === UNASSIGNED) {
        lines = lines.filter((line) => {
          const id = line.customer?.assignedSalesman ? String(line.customer.assignedSalesman) : null;
          return !id || !salesmanIds.has(id);
        });
      }
    }

    const blank = (name) => ({ name, today: 0, week: 0, month: 0 });
    const rows = new Map(categories.map((c) => [c.name, blank(c.name)]));
    const totals = blank(null);
    for (const line of lines) {
      if (!rows.has(line.category)) rows.set(line.category, blank(line.category));
      const row = rows.get(line.category);
      for (const p of periods) {
        if (line.at >= p.start && line.at < end) {
          row[p.key] += line.qty;
          totals[p.key] += line.qty;
        }
      }
    }
    const known = new Set(categories.map((c) => c.name));
    const out = [...rows.values()].filter((r) => known.has(r.name) || r.today || r.week || r.month);

    res.status(200).json({
      success: true,
      data: {
        periods: periods.map(({ key, label, from }) => ({ key, label, from, to: ymd({ y, m, d }) })),
        rows: out,
        totals: { today: totals.today, week: totals.week, month: totals.month },
        salesman
      }
    });
  } catch (error) {
    console.error('Get sales snapshot error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

const MONTH_PARAM = /^(\d{4})-(0[1-9]|1[0-2])$/;
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// A target row: the month before's net sales plus the growth percent — none
// when the category has no growth set or nothing was sold the month before
// (the same rule as the dashboard's dotted target run)
const targetRow = (extra, before, sold, growth) => {
  const raw = growth != null && before > 0 ? Math.round(before * (1 + growth / 100)) : null;
  const target = raw > 0 ? raw : null;
  return { ...extra, growth, before, sold, target, reached: target ? Math.round((sold / target) * 100) : null };
};
// The rows' targets added up, and what was sold against them — only rows
// with a target count, so a category without one neither helps nor hurts
const summed = (rows) => {
  const aimed = rows.filter((r) => r.target);
  const target = aimed.reduce((sum, r) => sum + r.target, 0);
  const sold = aimed.reduce((sum, r) => sum + r.sold, 0);
  const before = aimed.reduce((sum, r) => sum + r.before, 0);
  return { before, sold, target: target || null, reached: target ? Math.round((sold / target) * 100) : null };
};
const byTarget = (a, b) => (b.target || 0) - (a.target || 0) || b.sold - a.sold || String(a.name).localeCompare(String(b.name));

// GET /orders/stats/sales-targets — admin, investor
//   month=YYYY-MM              the month the targets are for; this month when
//                              left out (later months are cut back to it)
//   salesman=<id>|unassigned   only that salesman
// Each category's target for the month is the month before's net sales (as
// the monthly charts count them) plus the category's growth percent. The
// same rule gives every salesman a target per category, from their own
// assigned customers' sales; a salesman's whole target is those added up.
//   month, before: { key, label }    running: the month is not over yet
//   pace: share of the month gone (0–1) while it runs — where a bar "should"
//         be today — else null; day, days: today's date and the month's
//         length (India), while it runs
//   categories: [{ name, growth, before, sold, target, reached }]
//   total: the categories' targets added up, with what was sold against them
//   salesmen: [{ id, name, unassigned?, before, sold, target, reached,
//                categories: [...] }]
// GET /orders/salesman/sales-targets — a salesman, in the mobile app: always
// their own targets, whatever `salesman` says
exports.getSalesTargets = async (req, res) => {
  try {
    const salesmanParam = req.user?.role === 'salesman'
      ? String(req.user.id)
      : typeof req.query.salesman === 'string' ? req.query.salesman : '';
    if (salesmanParam && salesmanParam !== UNASSIGNED && !isId(salesmanParam)) {
      return res.status(400).json({ success: false, message: 'Invalid salesman' });
    }

    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const asked = MONTH_PARAM.exec(typeof req.query.month === 'string' ? req.query.month : '');
    let target = asked ? new Date(Number(asked[1]), Number(asked[2]) - 1, 1) : thisMonth;
    if (target > thisMonth) target = thisMonth;
    const before = new Date(target.getFullYear(), target.getMonth() - 1, 1);
    const { months, start, end } = monthWindow(null, keyOf(before), keyOf(target));

    const [categories, salesmen] = await Promise.all([
      Category.find().select('name growthTarget').sort({ createdAt: 1, _id: 1 }).lean(),
      Salesman.find().select('name').sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).lean()
    ]);
    const salesmanById = new Map(salesmen.map((s) => [String(s._id), s]));
    const growthOf = new Map(categories.map((c) => [c.name, c.growthTarget ?? null]));

    let only = null;
    if (salesmanParam === UNASSIGNED) only = UNASSIGNED;
    else if (salesmanParam) {
      if (!salesmanById.has(salesmanParam)) return res.status(404).json({ success: false, message: 'Salesman not found' });
      only = salesmanParam;
    }

    let customerIds = null;
    if (only && only !== UNASSIGNED) {
      customerIds = (await Customer.find({ assignedSalesman: only }).select('_id').lean()).map((c) => c._id);
    }
    const lines = customerIds && customerIds.length === 0
      ? []
      : await soldLines({ start, end, customerIds, customerFields: 'assignedSalesman' });

    const salesmanOf = (line) => {
      const id = line.customer?.assignedSalesman ? String(line.customer.assignedSalesman) : null;
      return id && salesmanById.has(id) ? id : UNASSIGNED;
    };
    // [before, sold] per category — company-wide, and per salesman
    const [beforeKey, monthKeyOut] = months.map((m) => m.key);
    const company = new Map();
    const perSalesman = new Map();
    const bump = (map, category, line) => {
      if (!map.has(category)) map.set(category, [0, 0]);
      const cell = map.get(category);
      if (line.month === beforeKey) cell[0] += line.qty;
      else if (line.month === monthKeyOut) cell[1] += line.qty;
    };
    for (const line of lines) {
      const sid = salesmanOf(line);
      if (only && sid !== only) continue;
      bump(company, line.category, line);
      if (!perSalesman.has(sid)) perSalesman.set(sid, new Map());
      bump(perSalesman.get(sid), line.category, line);
    }

    // Every category with a growth set is listed, sold or not; others only
    // when something moved
    const rowsOf = (map) => {
      const names = new Set([...categories.filter((c) => c.growthTarget != null).map((c) => c.name), ...map.keys()]);
      return [...names]
        .map((name) => {
          const [b, s] = map.get(name) || [0, 0];
          return targetRow({ name }, b, s, growthOf.get(name) ?? null);
        })
        .filter((r) => r.target || r.before || r.sold)
        .sort(byTarget);
    };

    const categoryRows = rowsOf(company);
    const people = only
      ? [only]
      : [...salesmen.map((s) => String(s._id)), ...(perSalesman.has(UNASSIGNED) ? [UNASSIGNED] : [])];
    const salesmanRows = people
      .map((id) => {
        const cats = rowsOf(perSalesman.get(id) || new Map());
        return {
          id,
          name: id === UNASSIGNED ? 'No assigned salesman' : salesmanById.get(id).name,
          ...(id === UNASSIGNED ? { unassigned: true } : {}),
          ...summed(cats),
          categories: cats
        };
      })
      .sort(byTarget);

    // How far into the month India is — where a bar should be by today
    const running = keyOf(target) === keyOf(thisMonth);
    let pace = null;
    let day = null;
    let days = null;
    if (running) {
      const { y, m, d } = istToday();
      days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      day = Math.min(d, days);
      pace = day / days;
    }

    res.status(200).json({
      success: true,
      data: {
        month: { key: months[1].key, label: months[1].label },
        before: { key: months[0].key, label: months[0].label },
        running,
        pace,
        day,
        days,
        categories: categoryRows,
        total: summed(categoryRows),
        salesmen: salesmanRows
      }
    });
  } catch (error) {
    console.error('Get sales targets error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

const PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;
// A whole list at once, for a PDF of every customer
const MAX_EXPORT = 5000;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// This month's target for each of these customers, as the salesman targets
// work it out: per category, last month's net pieces plus the category's
// growth percent; the customer's whole target is those added up. Returns
// Map(customerId → { month: { key, label }, total, categories: { name: target } })
// — customers with no target (nothing bought last month in a category with a
// growth set) are left out.
const customerTargets = async (customerIds) => {
  const out = new Map();
  if (!customerIds.length) return out;
  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const before = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 1, 1);
  const { months, start, end } = monthWindow(null, keyOf(before), keyOf(thisMonth));
  const [beforeKey, monthKey] = months.map((m) => m.key);

  const [categories, lines] = await Promise.all([
    Category.find().select('name growthTarget').lean(),
    soldLines({ start, end, customerIds: customerIds.map((id) => new mongoose.Types.ObjectId(id)), customerFields: 'name' })
  ]);
  const growthOf = new Map(categories.map((c) => [c.name, c.growthTarget ?? null]));

  // [before, sold] per category, per customer
  const per = new Map();
  for (const line of lines) {
    const id = line.customer?._id ? String(line.customer._id) : null;
    if (!id) continue;
    if (!per.has(id)) per.set(id, new Map());
    const cats = per.get(id);
    if (!cats.has(line.category)) cats.set(line.category, [0, 0]);
    const cell = cats.get(line.category);
    if (line.month === beforeKey) cell[0] += line.qty;
    else if (line.month === monthKey) cell[1] += line.qty;
  }

  for (const [id, cats] of per) {
    const rows = [...cats].map(([name, [b, s]]) => targetRow({ name }, b, s, growthOf.get(name) ?? null));
    const total = summed(rows);
    if (!total.target) continue;
    out.set(id, {
      month: { key: months[1].key, label: months[1].label },
      total: total.target,
      categories: Object.fromEntries(rows.filter((r) => r.target).map((r) => [r.name, r.target]))
    });
  }
  return out;
};

// GET /orders/stats/customer-categories — admin, investor
// GET /orders/salesman/customer-categories — a salesman, in the mobile app:
//   always their own assigned customers, whatever `salesman` says
// What each customer buys, category by category — one graph per customer.
//   months=… | from=…&to=… | period=…   the period, as for sales-breakdown
//   page=1&limit=10           a page of customers, busiest first
//   search=text               customers whose name or phone matches — these
//                             come back even with nothing bought, so a search
//                             always finds the customer
//   salesman=<id>|unassigned  only that salesman's assigned customers
//   all=1                     every matching customer (no monthly figures,
//                             unless monthly=1 asks for them)
// customers: [{ id, name, salesman, total, returned,
//               categories: [{ name, total, returned, monthly }] }]
exports.getCustomerCategories = async (req, res) => {
  try {
    const { months, start, end, unit, period } = periodWindow(req.query);
    const all =req.query.all === '1' || req.query.all === 'true';
    const withMonthly = !all || req.query.monthly === '1';
    const limit = all ? MAX_EXPORT : Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.limit, 10) || PAGE_SIZE));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
    const ownCustomers = req.user?.role === 'salesman';
    const salesmanParam = ownCustomers
      ? String(req.user.id)
      : typeof req.query.salesman === 'string' ? req.query.salesman : '';

    if (salesmanParam && salesmanParam !== UNASSIGNED && !isId(salesmanParam)) {
      return res.status(400).json({ success: false, message: 'Invalid salesman' });
    }

    const salesmen = await Salesman.find().select('name').lean();
    const salesmanById = new Map(salesmen.map((s) => [String(s._id), s]));
    let salesman = null;
    if (salesmanParam === UNASSIGNED) {
      salesman = { id: UNASSIGNED, name: 'No assigned salesman' };
    } else if (salesmanParam) {
      const found = salesmanById.get(salesmanParam);
      if (!found) return res.status(404).json({ success: false, message: 'Salesman not found' });
      salesman = { id: salesmanParam, name: found.name };
    }
    const assignedTo = (customer) => {
      const id = customer?.assignedSalesman ? String(customer.assignedSalesman) : null;
      return id && salesmanById.has(id) ? id : UNASSIGNED;
    };

    // The customers in question, where something narrows them
    const where = {};
    if (salesman && salesman.id !== UNASSIGNED) where.assignedSalesman = salesman.id;
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      where.$or = [{ name: pattern }, { phone: pattern }];
    }
    const narrowed = Object.keys(where).length > 0;
    let matching = null;
    if (narrowed) {
      matching = (await Customer.find(where).select('name assignedSalesman').lean())
        .filter((c) => !salesman || salesman.id !== UNASSIGNED || assignedTo(c) === UNASSIGNED);
    }

    let lines = [];
    if (!matching || matching.length) {
      lines = await soldLines({
        start,
        end,
        customerIds: matching ? matching.map((c) => c._id) : null,
        customerFields: 'name assignedSalesman'
      });
    }

    const { blank, add } = seriesFrom(months);
    const byCustomer = new Map();
    const entry = (customer) => {
      const id = String(customer._id);
      if (!byCustomer.has(id)) {
        const sid = assignedTo(customer);
        byCustomer.set(id, {
          ...blank({ id, name: customer.name, salesman: sid === UNASSIGNED ? null : salesmanById.get(sid).name }),
          cats: new Map()
        });
      }
      return byCustomer.get(id);
    };
    // A search shows a matching customer even with nothing bought
    if (search) for (const c of matching) entry(c);
    for (const line of lines) {
      // Orders of deleted customers have no one to show them under
      if (!line.customer?._id) continue;
      if (salesman?.id === UNASSIGNED && assignedTo(line.customer) !== UNASSIGNED) continue;
      const row = entry(line.customer);
      add(row, line);
      if (!row.cats.has(line.category)) row.cats.set(line.category, blank({ name: line.category }));
      add(row.cats.get(line.category), line);
    }

    const rows = [...byCustomer.values()]
      .filter((r) => search || active(r))
      .sort(byTotal);
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    const page = all ? 1 : Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    const pageRows = rows.slice((page - 1) * limit, page * limit);
    const targets = all ? null : await customerTargets(pageRows.map((r) => r.id));
    const customers = pageRows.map(({ cats, monthly, ...row }) => ({
      ...row,
      ...(withMonthly ? { monthly } : {}),
      ...(all ? {} : { target: targets.get(row.id) || null }),
      categories: [...cats.values()]
        .filter(active)
        .sort(byTotal)
        .map((c) => (withMonthly ? c : { name: c.name, total: c.total, returned: c.returned }))
    }));

    res.status(200).json({
      success: true,
      data: {
        unit,
        period,
        months: bucketsOut(months),
        page,
        pages,
        limit,
        count: rows.length,
        customers,
        filters: { search, salesman }
      }
    });
  } catch (error) {
    console.error('Get customer categories error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
