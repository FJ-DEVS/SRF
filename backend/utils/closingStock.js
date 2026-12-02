const Item = require('../models/Item');
const Order = require('../models/Order');
const Category = require('../models/Category');
const ClosingStock = require('../models/ClosingStock');
const DailyStock = require('../models/DailyStock');
const { buildReorderContext, computeReorderRow } = require('./reorder');

// Closing stock: what each category had on hand when a month ended.
//
// Stock can be set straight on an item (an edit, an Excel import) with no
// record of the change, so past stock can't be worked back from orders.
// Instead the server writes down each category's stock on hand against the
// current month every half hour; the last figure taken before a month ends
// is that month's closing stock. Months are counted in Indian time, so
// October closes at midnight IST on 31 October whatever the server's clock.
//
// The same snapshot takes the sum of each category's item reorder levels.
// Reorder levels follow sales (see utils/reorder.js), so that sum floats; a
// month with no snapshot has it worked out as of its last moment instead,
// with the reorder rules the items carry today.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SNAPSHOT_EVERY_MS = 30 * 60 * 1000;
const BILLED_STATUSES = ['billed', 'delivered'];

// "YYYY-MM" of a moment, in Indian time
const istMonthKey = (date = new Date()) => {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
};

// The last moment of a "YYYY-MM" month, in Indian time
const istMonthEnd = (key) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS - 1);
};

// Stock on hand per category right now: { [category]: pieces }. Every
// category is listed, even one with no items yet.
const stockByCategory = async () => {
  const [categories, sums] = await Promise.all([
    Category.find().select('name').lean(),
    Item.aggregate([{ $group: { _id: { $ifNull: ['$category', ''] }, qty: { $sum: { $ifNull: ['$quantity', 0] } } } }])
  ]);
  const stock = {};
  for (const c of categories) stock[c.name] = 0;
  for (const s of sums) stock[s._id || ''] = s.qty;
  return stock;
};

// The items that carry a reorder rule — the only ones with a reorder level
const reorderTracked = () =>
  Item.find({ reorder: { $ne: null } }).select('name category price quantity checkLevel reorder').lean();

// The sum of the item reorder levels in each category, as the reorder rules
// work out at `now`: { [category]: pieces }. Categories with no tracked
// items are left out.
const reorderByCategory = async (now = new Date(), tracked = null) => {
  const items = tracked || (await reorderTracked());
  if (!items.length) return {};
  const ctx = await buildReorderContext(items, now);
  const sums = {};
  for (const item of items) {
    const row = computeReorderRow(item, ctx);
    if (row.reorderLevel == null) continue;
    sums[row.category] = (sums[row.category] || 0) + row.reorderLevel;
  }
  return sums;
};

// Per category, today: the items holding stock, and those of them not sold
// (billed) once in the last `days` days — stock that isn't moving.
//   { [category]: { stocked: { items, pieces }, idle: { items, pieces } } }
const idleStockByCategory = async (days = 90, now = new Date()) => {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const [moving, items] = await Promise.all([
    Order.distinct('items.item', {
      type: 'sell order',
      status: { $in: BILLED_STATUSES },
      $or: [{ billedAt: { $gte: since } }, { billedAt: null, createdAt: { $gte: since } }]
    }),
    Item.find({ quantity: { $gt: 0 } }).select('category quantity').lean()
  ]);
  const sold = new Set(moving.map(String));
  const out = {};
  for (const item of items) {
    const key = item.category || '';
    if (!out[key]) out[key] = { stocked: { items: 0, pieces: 0 }, idle: { items: 0, pieces: 0 } };
    out[key].stocked.items += 1;
    out[key].stocked.pieces += item.quantity;
    if (!sold.has(String(item._id))) {
      out[key].idle.items += 1;
      out[key].idle.pieces += item.quantity;
    }
  }
  return out;
};

// Write this month's figures for every category (overwriting the last ones)
const snapshotClosingStock = async (now = new Date()) => {
  const month = istMonthKey(now);
  const [stock, reorder] = await Promise.all([stockByCategory(), reorderByCategory(now)]);
  const ops = Object.entries(stock).map(([category, qty]) => ({
    updateOne: {
      filter: { category, month },
      update: {
        $set: { auto: qty, autoAt: now, reorderAuto: reorder[category] ?? 0 },
        $setOnInsert: { category, month }
      },
      upsert: true
    }
  }));
  if (ops.length) await ClosingStock.bulkWrite(ops, { ordered: false });
  return { month, categories: ops.length };
};

// "YYYY-MM-DD" of a moment, in Indian time
const istDayKey = (date = new Date()) => new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

// The current stock of every item: [{ item, name, category, quantity }]
const currentItemStock = async () => {
  const items = await Item.find().select('name category quantity').sort({ name: 1 }).lean();
  return items.map((i) => ({ item: i._id, name: i.name || '', category: i.category || '', quantity: i.quantity || 0 }));
};

// Write today's figure for every item (overwriting the last one taken today)
const snapshotDailyStock = async (now = new Date()) => {
  const date = istDayKey(now);
  const items = await currentItemStock();
  await DailyStock.updateOne({ date }, { $set: { takenAt: now, items }, $setOnInsert: { date } }, { upsert: true });
  return { date, items: items.length };
};

// Milliseconds from `now` to 23:58 Indian time — today's, or tomorrow's once
// that has passed — when one last daily snapshot is taken before the day ends
const msToNightSnapshot = (now = new Date()) => {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const target = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 23, 58) - IST_OFFSET_MS;
  const ms = target - now.getTime();
  return ms > 60 * 1000 ? ms : ms + 24 * 60 * 60 * 1000;
};

let timer = null;
let nightTimer = null;
const startClosingStockSnapshots = () => {
  if (timer) return;
  const run = () => {
    snapshotClosingStock().catch((error) => console.error('Closing stock snapshot error:', error));
    snapshotDailyStock().catch((error) => console.error('Daily stock snapshot error:', error));
  };
  run();
  timer = setInterval(run, SNAPSHOT_EVERY_MS);
  // Never the reason the process stays up
  if (timer.unref) timer.unref();
  const night = () => {
    nightTimer = setTimeout(() => {
      run();
      night();
    }, msToNightSnapshot());
    if (nightTimer.unref) nightTimer.unref();
  };
  night();
};

module.exports = {
  istMonthKey,
  istMonthEnd,
  stockByCategory,
  reorderTracked,
  reorderByCategory,
  idleStockByCategory,
  snapshotClosingStock,
  istDayKey,
  currentItemStock,
  snapshotDailyStock,
  msToNightSnapshot,
  startClosingStockSnapshots
};
