const mongoose = require('mongoose');
const DailyStock = require('../models/DailyStock');
const Order = require('../models/Order');
const { istDayKey, currentItemStock } = require('../utils/closingStock');

// Daily closing stock — every item's stock as the day closed, kept from the
// day this went live (see models/DailyStock.js). Today has not closed, so it
// reads the stock on hand right now.

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const validDay = (s) => {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const noon = new Date(`${s}T12:00:00+05:30`);
  return !Number.isNaN(noon.getTime()) && istDayKey(noon) === s;
};
// The first moment after a "YYYY-MM-DD" day ends, Indian time
const dayEnd = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1) - IST_OFFSET_MS);
};

// One day's stock: { date, takenAt, live, items } — null if none was kept
const stockOn = async (date, today) => {
  if (date === today) return { date, takenAt: new Date(), live: true, items: await currentItemStock() };
  const doc = await DailyStock.findOne({ date }).lean();
  return doc ? { date, takenAt: doc.takenAt, live: false, items: doc.items } : null;
};

const savedDays = async () => (await DailyStock.distinct('date')).sort().reverse();

const fromText = (dates) =>
  dates.length ? `Daily stock is kept from ${dates[dates.length - 1]}.` : 'No daily stock has been saved yet.';

// GET /api/closing-stock/daily — admin
//   date=YYYY-MM-DD      the day to show (default today: the stock right now)
//   compare=YYYY-MM-DD   the day to set it against (default the last day kept
//                        before it; `none` for no comparison)
// {
//   date, live, takenAt, today, dates (days kept, newest first),
//   compare: { date, takenAt } | null,
//   items: [{ id, name, category, quantity, compare, change }],
//   categories: [{ category, quantity, compare, change, items, changed }]
// }
// `quantity` / `compare` are null for an item that didn't exist that day.
exports.getDailyStock = async (req, res) => {
  try {
    const today = istDayKey();
    const date = req.query.date || today;
    if (!validDay(date)) return res.status(400).json({ success: false, message: 'Date must be YYYY-MM-DD' });
    if (date > today) return res.status(400).json({ success: false, message: 'That date has not come yet' });

    const dates = await savedDays();
    const main = await stockOn(date, today);
    if (!main) {
      return res
        .status(404)
        .json({ success: false, message: `No stock was saved for ${date}. ${fromText(dates)}`, dates, today });
    }

    let compareDate = req.query.compare;
    if (compareDate === 'none') compareDate = null;
    else if (compareDate === undefined || compareDate === '') compareDate = dates.find((d) => d < date) || null;
    else if (!validDay(compareDate) || compareDate > today) {
      return res.status(400).json({ success: false, message: 'Compare date must be YYYY-MM-DD, not in the future' });
    }
    let other = null;
    if (compareDate) {
      other = await stockOn(compareDate, today);
      if (!other) {
        return res.status(404).json({
          success: false,
          message: `No stock was saved for ${compareDate}. ${fromText(dates)}`,
          dates,
          today
        });
      }
    }

    // Every item in either day, by id
    const rows = new Map();
    for (const it of main.items) {
      rows.set(String(it.item), { id: String(it.item), name: it.name, category: it.category, quantity: it.quantity, compare: null });
    }
    if (other) {
      for (const it of other.items) {
        const id = String(it.item);
        const row = rows.get(id);
        if (row) row.compare = it.quantity;
        else rows.set(id, { id, name: it.name, category: it.category, quantity: null, compare: it.quantity });
      }
    }
    const items = [...rows.values()].map((r) => ({
      ...r,
      change: other ? (r.quantity ?? 0) - (r.compare ?? 0) : null
    }));
    items.sort((a, b) => a.name.localeCompare(b.name));

    const byCategory = new Map();
    for (const it of items) {
      const c = byCategory.get(it.category) || { category: it.category, quantity: 0, compare: other ? 0 : null, items: 0, changed: 0 };
      c.quantity += it.quantity ?? 0;
      if (other) c.compare += it.compare ?? 0;
      c.items += 1;
      if (it.change) c.changed += 1;
      byCategory.set(it.category, c);
    }
    const categories = [...byCategory.values()]
      .map((c) => ({ ...c, change: other ? c.quantity - c.compare : null }))
      .sort((a, b) => (a.category || '~').localeCompare(b.category || '~'));

    res.json({
      success: true,
      data: {
        date,
        live: main.live,
        takenAt: main.takenAt,
        today,
        dates,
        compare: other ? { date: other.date, takenAt: other.takenAt, live: other.live } : null,
        items,
        categories
      }
    });
  } catch (error) {
    console.error('Daily stock error:', error);
    res.status(500).json({ success: false, message: 'Could not load the daily stock' });
  }
};

// What an order does to one item's stock, as far as its type and status tell:
// a number (+ in, − out) and a few words — or a zero with why not
const effectOf = (order, line, created, updated) => {
  const qty = line.quantity || 0;
  if (order.type === 'sell order') {
    if (order.status === 'cancelled') {
      if (created && updated) return { effect: 0, note: 'Placed and cancelled — no change' };
      if (updated) return { effect: qty, note: 'Cancelled — stock put back' };
      return { effect: -qty, note: 'Placed (cancelled later)' };
    }
    return created ? { effect: -qty, note: 'Placed — stock taken' } : { effect: 0, note: 'Placed earlier — status changed' };
  }
  if (order.type === 'purchase order') {
    return order.status === 'completed'
      ? { effect: qty, note: 'Purchase completed — stock added' }
      : { effect: 0, note: 'Purchase not completed — no stock yet' };
  }
  // Return order
  if (order.status !== 'completed') return { effect: 0, note: 'Return not completed — no stock yet' };
  const back = line.restockQuantity ?? (order.restocked === false ? 0 : qty);
  const damaged = line.damagedQuantity ?? 0;
  return {
    effect: back,
    note: damaged ? `Returned — ${back} to stock, ${damaged} damaged` : 'Returned to stock'
  };
};

// GET /api/closing-stock/daily/movements — admin
//   item=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD
// The orders with this item created or changed after `from` closed and up to
// the close of `to` (now, for today) — what can explain a change in its
// stock between the two days. Stock edits by hand, Excel imports and the
// damaged list are not orders, so a change these don't add up to came from
// one of those.
exports.getItemMovements = async (req, res) => {
  try {
    const { item, from, to } = req.query;
    if (!mongoose.isValidObjectId(item)) return res.status(400).json({ success: false, message: 'Item is required' });
    if (!validDay(from) || !validDay(to) || from >= to) {
      return res.status(400).json({ success: false, message: 'from and to must be YYYY-MM-DD, from before to' });
    }
    const start = dayEnd(from);
    const end = to === istDayKey() ? new Date() : dayEnd(to);
    const inWindow = (d) => d && d >= start && d < end;

    const orders = await Order.find({
      'items.item': item,
      $or: [
        { createdAt: { $gte: start, $lt: end } },
        { updatedAt: { $gte: start, $lt: end } },
        { billedAt: { $gte: start, $lt: end } }
      ]
    })
      .select('type status items createdAt updatedAt billedAt billNumber customerName customerModel restocked placedByName')
      .populate('customerName', 'name')
      .sort({ createdAt: 1 })
      .lean();

    const rows = [];
    for (const order of orders) {
      for (const line of order.items) {
        if (String(line.item) !== String(item)) continue;
        const { effect, note } = effectOf(order, line, inWindow(order.createdAt), inWindow(order.updatedAt));
        rows.push({
          id: String(order._id),
          type: order.type,
          status: order.status,
          quantity: line.quantity,
          effect,
          note,
          party: order.customerName?.name || '',
          billNumber: order.billNumber || '',
          placedBy: order.placedByName || '',
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
          billedAt: order.billedAt || null
        });
      }
    }
    res.json({
      success: true,
      data: { from, to, orders: rows, net: rows.reduce((s, r) => s + r.effect, 0) }
    });
  } catch (error) {
    console.error('Item movements error:', error);
    res.status(500).json({ success: false, message: 'Could not load the orders' });
  }
};
