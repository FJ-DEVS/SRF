const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const Salesman = require('../models/Salesman');
const ShadeCard = require('../models/ShadeCard');
const ShadeCardOrder = require('../models/ShadeCardOrder');
const Category = require('../models/Category');
const { periodWindow, bucketIndexer, bucketsOut, soldLines } = require('../utils/categorySales');

// The branch manager's reports on shade cards ("folders") and new counters
// (customers). Read only.
//
// A folder counts as given once its order is placed — cancelled orders, and
// shops' requests still waiting for the admin, don't count — as in the
// admin's shade card summary. It counts for the salesman whose allocation it
// came from; "Office" orders used nobody's.
//
// A counter is new on the day the customer was added, and counts for the
// salesman the customer is assigned to today, as in the sales reports.

const GIVEN = { $nin: ['cancelled', 'requested'] };
const UNASSIGNED = 'unassigned';
const OFFICE = 'office';
const MAX_LISTED = 1000;

const serverError = (res, label, error) => {
  console.error(`${label} error:`, error);
  res.status(500).json({ success: false, message: 'Internal server error' });
};

const salesmenByName = (fields) =>
  Salesman.find().select(fields).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).lean();

// GET /api/branch-reports/folders — admin, branch manager
// Per salesman and shade card: allocated, given and still left, right now.
// { cards: [{ id, name }], salesmen: [{ id, name, allocated, given, left,
//   cards: { [cardId]: { allocated, given, left } } }] }
exports.getFolders = async (req, res) => {
  try {
    const [salesmen, cards] = await Promise.all([
      salesmenByName('name shadeCardAllocations'),
      ShadeCard.find().select('name isActive').collation({ locale: 'en', numericOrdering: true }).sort({ name: 1 }).lean()
    ]);
    // Hidden cards show only while someone has some on orders
    const inUse = new Set();
    for (const s of salesmen) for (const a of s.shadeCardAllocations || []) if (a.used > 0) inUse.add(String(a.shadeCard));
    const shown = cards.filter((c) => c.isActive || inUse.has(String(c._id)));

    const rows = salesmen.map((s) => {
      const own = new Map((s.shadeCardAllocations || []).map((a) => [String(a.shadeCard), a]));
      const row = { id: String(s._id), name: s.name, allocated: 0, given: 0, left: 0, cards: {} };
      for (const c of shown) {
        const a = own.get(String(c._id));
        if (!c.isActive && !(a?.used > 0)) continue;
        const cell = { allocated: a?.quota || 0, given: a?.used || 0 };
        cell.left = Math.max(cell.allocated - cell.given, 0);
        row.cards[c._id] = cell;
        for (const k of ['allocated', 'given', 'left']) row[k] += cell[k];
      }
      return row;
    });
    res.json({ success: true, data: { cards: shown.map((c) => ({ id: String(c._id), name: c.name })), salesmen: rows } });
  } catch (error) {
    serverError(res, 'Branch folders', error);
  }
};

// GET /api/branch-reports/new-counters?period=1w|1m|3m|q|1y&offset=n
// New counters against folders given, per salesman and per bucket of the
// period (days, weeks, months or quarters).
// { unit, months, totals, rows: [{ id, name, counters, folders,
//   monthlyCounters, monthlyFolders }], customers: [{ id, name, phone,
//   salesman, salesmanId, createdAt, folders }], customerCount }
exports.getNewCounters = async (req, res) => {
  try {
    const { months, start, end, unit, period } = periodWindow(req.query);
    const [salesmen, customers, orders] = await Promise.all([
      salesmenByName('name'),
      Customer.find({ createdAt: { $gte: start, $lt: end } })
        .select('name phone assignedSalesman createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      ShadeCardOrder.find({ status: GIVEN, createdAt: { $gte: start, $lt: end } })
        .select('salesman salesmanName totalQuantity createdAt')
        .lean()
    ]);

    const indexOf = bucketIndexer(months);
    const blank = (id, name) => ({
      id,
      name,
      counters: 0,
      folders: 0,
      monthlyCounters: months.map(() => 0),
      monthlyFolders: months.map(() => 0)
    });
    const rows = new Map(salesmen.map((s) => [String(s._id), blank(String(s._id), s.name)]));
    const nameOf = new Map(salesmen.map((s) => [String(s._id), s.name]));
    const rowFor = (id, name) => {
      if (!rows.has(id)) rows.set(id, blank(id, name));
      return rows.get(id);
    };

    const assignedTo = (c) => {
      const id = c.assignedSalesman ? String(c.assignedSalesman) : '';
      return nameOf.has(id) ? id : UNASSIGNED;
    };
    for (const c of customers) {
      const i = indexOf(c.createdAt);
      if (i < 0) continue;
      const row = rowFor(assignedTo(c), 'No assigned salesman');
      row.counters += 1;
      row.monthlyCounters[i] += 1;
    }
    for (const o of orders) {
      const i = indexOf(o.createdAt);
      if (i < 0) continue;
      const row = o.salesman
        ? rowFor(String(o.salesman), o.salesmanName || 'Deleted salesman')
        : rowFor(OFFICE, 'Office');
      row.folders += o.totalQuantity;
      row.monthlyFolders[i] += o.totalQuantity;
    }

    // Folders each of the new counters has had, at any time
    const listed = customers.slice(0, MAX_LISTED);
    const had = await ShadeCardOrder.aggregate([
      { $match: { status: GIVEN, customer: { $in: listed.map((c) => c._id) } } },
      { $group: { _id: '$customer', quantity: { $sum: '$totalQuantity' } } }
    ]);
    const hadOf = new Map(had.map((h) => [String(h._id), h.quantity]));

    const out = [...rows.values()].sort(
      (a, b) => b.counters - a.counters || b.folders - a.folders || a.name.localeCompare(b.name)
    );
    res.json({
      success: true,
      data: {
        unit,
        period,
        months: bucketsOut(months),
        rows: out,
        totals: {
          counters: out.reduce((n, r) => n + r.counters, 0),
          folders: out.reduce((n, r) => n + r.folders, 0)
        },
        customerCount: customers.length,
        customers: listed.map((c) => {
          const sid = assignedTo(c);
          return {
            id: String(c._id),
            name: c.name,
            phone: c.phone,
            salesmanId: sid,
            salesman: sid === UNASSIGNED ? null : nameOf.get(sid),
            createdAt: c.createdAt,
            folders: hadOf.get(String(c._id)) || 0
          };
        })
      }
    });
  } catch (error) {
    serverError(res, 'New counters', error);
  }
};

// The first moment, Indian time, of a "YYYY-MM-DD" day — or of the day after
// it — or null for anything that isn't a day
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const dayStart = (value, plus = 0) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === 'string' ? value : '');
  if (!m) return null;
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (day.toISOString().slice(0, 10) !== value) return null;
  return new Date(day.getTime() + plus * 24 * 60 * 60 * 1000 - IST_OFFSET_MS);
};
const MAX_MOVEMENT_DAYS = 1100; // three years

// GET /api/branch-reports/movement?from=YYYY-MM-DD&to=YYYY-MM-DD
// — admin, investor, branch manager. Tally's Movement Analysis: pieces
// billed between two days (both included), less returns that came back, per
// salesman, customer and category. What counts is as in the sales reports.
// { from, to, categories: [name], salesmen: [{ id, name,
//   customers: [{ id, name, cells: { [category]: qty } }] }] }
exports.getMovement = async (req, res) => {
  try {
    const { from, to } = req.query;
    const start = dayStart(from);
    const end = dayStart(to, 1);
    if (!start || !end || start >= end) {
      return res.status(400).json({ success: false, message: 'Pick a from date and a to date on or after it' });
    }
    if (end - start > MAX_MOVEMENT_DAYS * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ success: false, message: 'Pick a period of three years or less' });
    }
    const [salesmen, categories, lines] = await Promise.all([
      salesmenByName('name'),
      Category.find().select('name').sort({ createdAt: 1, _id: 1 }).lean(),
      soldLines({ start, end, customerFields: 'name assignedSalesman' })
    ]);
    const nameOf = new Map(salesmen.map((s) => [String(s._id), s.name]));

    const groups = new Map();
    const moved = new Set();
    for (const line of lines) {
      const sid = String(line.customer?.assignedSalesman || '');
      const gid = nameOf.has(sid) ? sid : UNASSIGNED;
      if (!groups.has(gid)) {
        groups.set(gid, { id: gid, name: nameOf.get(gid) || 'No assigned salesman', customers: new Map() });
      }
      const { customers } = groups.get(gid);
      const cid = line.customer ? String(line.customer._id) : 'deleted';
      if (!customers.has(cid)) customers.set(cid, { id: cid, name: line.customer?.name || 'Deleted customers', cells: {} });
      const { cells } = customers.get(cid);
      cells[line.category] = (cells[line.category] || 0) + line.qty;
      moved.add(line.category);
    }

    const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
    const known = categories.map((c) => c.name);
    res.json({
      success: true,
      data: {
        from,
        to,
        categories: [...known.filter((n) => moved.has(n)), ...[...moved].filter((n) => !known.includes(n)).sort()],
        salesmen: [...groups.values()]
          .map((g) => ({ ...g, customers: [...g.customers.values()].sort(byName) }))
          .sort((a, b) => (a.id === UNASSIGNED) - (b.id === UNASSIGNED) || byName(a, b))
      }
    });
  } catch (error) {
    serverError(res, 'Movement report', error);
  }
};

// GET /api/branch-reports/customer-folders/:id
// The shade cards one customer has been given, all time.
// { total, cards: [{ name, quantity, orders, lastAt }], orders: [...] }
exports.getCustomerFolders = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'Customer not found' });
    }
    const orders = await ShadeCardOrder.find({ customer: req.params.id, status: GIVEN })
      .select('orderNumber salesmanName items totalQuantity status createdAt')
      .sort({ createdAt: -1 })
      .lean();
    // By card, under the name on its latest order — a renamed card is one row
    const cards = new Map();
    for (const o of orders) {
      for (const line of o.items) {
        const key = String(line.shadeCard);
        if (!cards.has(key)) cards.set(key, { id: key, name: line.name, quantity: 0, orders: 0, lastAt: o.createdAt });
        const c = cards.get(key);
        c.quantity += line.quantity;
        c.orders += 1;
      }
    }
    res.json({
      success: true,
      data: {
        total: orders.reduce((n, o) => n + o.totalQuantity, 0),
        cards: [...cards.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)),
        orders: orders.map((o) => ({
          id: String(o._id),
          orderNumber: o.orderNumber,
          salesman: o.salesmanName,
          items: o.items.map((l) => ({ name: l.name, quantity: l.quantity })),
          totalQuantity: o.totalQuantity,
          status: o.status,
          createdAt: o.createdAt
        }))
      }
    });
  } catch (error) {
    serverError(res, 'Customer folders', error);
  }
};
