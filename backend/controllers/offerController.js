const mongoose = require('mongoose');
const Offer = require('../models/Offer');
const Item = require('../models/Item');
const Customer = require('../models/Customer');
const Salesman = require('../models/Salesman');
const { getIO } = require('../socket');
const { listIdleItems } = require('../utils/nonMoving');
const { allowedCategoryNames, ownCategoryScope } = require('../utils/permissions');
const {
  istDayStart,
  istDayEnd,
  offerStatus,
  liveItemsFor,
  orderedSheets,
  offerStockLeft,
  offerLines,
  summarize,
  publicLine
} = require('../utils/offerSavings');

// Mega Discount Sale offers. The admin builds one from stock that hasn't
// sold for months, with a rupee discount per sheet on each item and a period;
// customers see the items and what they saved, salesmen what their customers
// saved. See models/Offer.js and utils/offerSavings.js.

const DAY = /^\d{4}-\d{2}-\d{2}/;
// Ended offers stay in the app this long, so a customer can still see what
// they saved in one
const RECENT_DAYS = 60;

const fail = (res, status, message) => res.status(status).json({ success: false, message });

// Offers that items are listed in are announced to the apps' item lists
const itemsChanged = () => {
  try {
    getIO().emit('items_updated');
  } catch (_) {
    // No socket server (scripts, tests) — nothing to tell
  }
};

// [{ item, discount }] from the admin form → offer items with the item's
// name, category and offer stock, or { error }.
//
// The offer stock is what is in stock now, plus what the period's orders so
// far already took (they count in the offer). When editing, `offer` is the
// offer as it was: items already on it keep their stock.
const buildItems = async (rows, { from, to }, offer = null) => {
  if (!Array.isArray(rows)) return { error: 'Items must be a list' };
  const seen = new Map();
  for (const row of rows) {
    if (!row || !row.item) continue;
    const id = String(row.item);
    if (!mongoose.isValidObjectId(id)) return { error: 'An item ID is invalid' };
    const discount = Number(row.discount);
    if (!Number.isFinite(discount) || discount <= 0) {
      return { error: 'Every item needs a discount per sheet above ₹0' };
    }
    seen.set(id, Math.round(discount * 100) / 100);
  }
  if (seen.size === 0) return { error: 'Add at least one item to the offer' };

  const items = await Item.find({ _id: { $in: [...seen.keys()] } }).select('name category quantity').lean();
  if (items.length !== seen.size) return { error: 'Some of the items no longer exist' };

  const now = new Date();
  const ids = [...seen.keys()];
  const ordered = await orderedSheets(ids, from, now);
  const before = offer && +offer.fromDate !== +from ? await orderedSheets(ids, offer.fromDate, now) : ordered;
  const kept = new Map((offer?.items || []).map((i) => [String(i.item), i.stock]));
  const stockOf = (item) => {
    const id = String(item._id);
    const sold = ordered.get(id) || 0;
    // A moved start date changes which orders count, not what is left
    if (kept.get(id) != null) return Math.max(0, kept.get(id) + sold - (before.get(id) || 0));
    // On an offer that ended before the stock was kept
    if (kept.has(id) && to < now) return null;
    return (item.quantity || 0) + sold;
  };
  return {
    items: items
      .map((i) => ({
        item: i._id,
        itemName: i.name,
        category: i.category || '',
        discount: seen.get(String(i._id)),
        stock: stockOf(i)
      }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.itemName.localeCompare(b.itemName))
  };
};

// The first item of `items` already in another offer whose period overlaps
// [from, to] — two offers on one item would stack their discounts
const findClash = async (items, from, to, exceptId = null) => {
  const ids = items.map((i) => String(i.item));
  const filter = {
    fromDate: { $lte: to },
    toDate: { $gte: from },
    'items.item': { $in: ids }
  };
  if (exceptId) filter._id = { $ne: exceptId };
  const other = await Offer.findOne(filter).select('name items').lean();
  if (!other) return null;
  const clash = items.find((i) => other.items.some((o) => String(o.item) === String(i.item)));
  return { offer: other.name, item: clash?.itemName || 'An item' };
};

// The period from the form: { from, to } or { error }
const readPeriod = (fromDate, toDate) => {
  if (!DAY.test(String(fromDate || '')) || !DAY.test(String(toDate || ''))) {
    return { error: 'From and To dates are required' };
  }
  const from = istDayStart(fromDate);
  const to = istDayEnd(toDate);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { error: 'A date is invalid' };
  if (to < from) return { error: 'To date must be on or after From date' };
  return { from, to };
};

const withStatus = (offer, now = new Date()) => ({
  ...(typeof offer.toObject === 'function' ? offer.toObject() : offer),
  status: offerStatus(offer, now)
});

// --- Admin -----------------------------------------------------------------

// GET /api/offers/candidates?months=3 — items holding stock that haven't sold
// for `months` or more, to build an offer from. `offer` names an offer that
// already lists the item and has not ended.
exports.getCandidates = async (req, res) => {
  try {
    const now = new Date();
    const months = Math.min(Math.max(parseInt(req.query.months, 10) || 3, 0), 24);
    const idle = months > 0
      ? await listIdleItems({ now, minMonths: months, select: 'name category price quantity createdAt' })
      : (await Item.find({ quantity: { $gt: 0 } }).select('name category price quantity createdAt').lean())
          .map((item) => ({ item, last: null, since: null, months: 0 }));

    const running = await Offer.find({ toDate: { $gte: now } }).select('name items').lean();
    const offerOf = new Map();
    for (const o of running) for (const i of o.items) offerOf.set(String(i.item), { id: String(o._id), name: o.name });

    const items = idle
      .map(({ item, last, since, months: m }) => ({
        id: String(item._id),
        name: item.name,
        category: item.category || '',
        quantity: item.quantity || 0,
        price: item.price || 0,
        lastSoldAt: last,
        neverSold: !last && Boolean(since),
        idleMonths: m,
        idleDays: since ? Math.floor((now - new Date(since)) / 86400000) : null,
        offer: offerOf.get(String(item._id)) || null
      }))
      .sort((a, b) => a.category.localeCompare(b.category) || (b.idleDays ?? 0) - (a.idleDays ?? 0));

    res.status(200).json({ success: true, data: { months, items } });
  } catch (error) {
    console.error('Get offer candidates error:', error);
    fail(res, 500, 'Internal server error');
  }
};

exports.createOffer = async (req, res) => {
  try {
    const { name, note, fromDate, toDate, items } = req.body;
    if (!name || !String(name).trim()) return fail(res, 400, 'Offer name is required');
    const period = readPeriod(fromDate, toDate);
    if (period.error) return fail(res, 400, period.error);
    const built = await buildItems(items, period);
    if (built.error) return fail(res, 400, built.error);
    const clash = await findClash(built.items, period.from, period.to);
    if (clash) {
      return fail(res, 400, `${clash.item} is already in "${clash.offer}" for some of these dates`);
    }

    const offer = await Offer.create({
      name: String(name).trim(),
      note: String(note || '').trim(),
      fromDate: period.from,
      toDate: period.to,
      items: built.items
    });
    itemsChanged();
    res.status(201).json({ success: true, message: 'Offer created', data: withStatus(offer) });
  } catch (error) {
    console.error('Create offer error:', error);
    fail(res, 500, error.message || 'Internal server error');
  }
};

// GET /api/offers — every offer, newest first, each with its totals so far
exports.getOffers = async (req, res) => {
  try {
    const now = new Date();
    const offers = await Offer.find().sort({ fromDate: -1, createdAt: -1 }).lean();
    const live = await liveItemsFor(offers);
    const data = [];
    for (const offer of offers) {
      const lines = await offerLines(offer, { liveItems: live });
      const s = summarize(lines, now);
      const left = await offerStockLeft(offer, { liveItems: live, now });
      data.push({
        ...withStatus(offer, now),
        summary: {
          soldOut: [...left.values()].filter((n) => n <= 0).length,
          discount: s.discount,
          billed: s.billed,
          pending: s.pending,
          sheets: s.sheets,
          customers: new Set(lines.filter((l) => l.discount > 0).map((l) => l.customerId)).size
        }
      });
    }
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Get offers error:', error);
    fail(res, 500, 'Internal server error');
  }
};

exports.getOffer = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Offer not found');
    const offer = await Offer.findById(req.params.id).lean();
    if (!offer) return fail(res, 404, 'Offer not found');
    res.status(200).json({ success: true, data: withStatus(offer) });
  } catch (error) {
    console.error('Get offer error:', error);
    fail(res, 500, 'Internal server error');
  }
};

exports.updateOffer = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Offer not found');
    const offer = await Offer.findById(req.params.id);
    if (!offer) return fail(res, 404, 'Offer not found');
    const { name, note, fromDate, toDate, items } = req.body;

    if (name !== undefined) {
      if (!String(name).trim()) return fail(res, 400, 'Offer name is required');
      offer.name = String(name).trim();
    }
    if (note !== undefined) offer.note = String(note || '').trim();
    const was = { fromDate: offer.fromDate, items: offer.toObject().items };
    if (fromDate !== undefined || toDate !== undefined) {
      const period = readPeriod(fromDate, toDate);
      if (period.error) return fail(res, 400, period.error);
      offer.fromDate = period.from;
      offer.toDate = period.to;
    }
    if (items !== undefined || fromDate !== undefined || toDate !== undefined) {
      const built = await buildItems(items ?? was.items, { from: offer.fromDate, to: offer.toDate }, was);
      if (built.error) return fail(res, 400, built.error);
      offer.items = built.items;
    }
    const clash = await findClash(offer.items, offer.fromDate, offer.toDate, offer._id);
    if (clash) {
      return fail(res, 400, `${clash.item} is already in "${clash.offer}" for some of these dates`);
    }

    await offer.save();
    itemsChanged();
    res.status(200).json({ success: true, message: 'Offer updated', data: withStatus(offer) });
  } catch (error) {
    console.error('Update offer error:', error);
    fail(res, 500, error.message || 'Internal server error');
  }
};

exports.deleteOffer = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Offer not found');
    const offer = await Offer.findByIdAndDelete(req.params.id);
    if (!offer) return fail(res, 404, 'Offer not found');
    itemsChanged();
    res.status(200).json({ success: true, message: 'Offer deleted' });
  } catch (error) {
    console.error('Delete offer error:', error);
    fail(res, 500, 'Internal server error');
  }
};

// Salesmen linked to each customer: their assigned salesman, then whoever
// placed an order counted in the offer
const salesmenByCustomer = async (customers, lines) => {
  const ids = new Map();
  const add = (customerId, salesmanId) => {
    if (!salesmanId) return;
    if (!ids.has(customerId)) ids.set(customerId, []);
    if (!ids.get(customerId).includes(salesmanId)) ids.get(customerId).push(salesmanId);
  };
  for (const c of customers) add(String(c._id), c.assignedSalesman ? String(c.assignedSalesman) : null);
  for (const l of lines) if (l.createdByType === 'salesman') add(l.customerId, l.createdBy);
  const all = [...new Set([...ids.values()].flat())].filter((id) => mongoose.isValidObjectId(id));
  const salesmen = await Salesman.find({ _id: { $in: all } }).select('name username').lean();
  const byId = new Map(salesmen.map((s) => [String(s._id), s]));
  return { ids, byId };
};

// GET /api/offers/:id/report — what every customer saved, and every item moved
exports.getOfferReport = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Offer not found');
    const offer = await Offer.findById(req.params.id).lean();
    if (!offer) return fail(res, 404, 'Offer not found');
    const now = new Date();

    const live = await liveItemsFor([offer]);
    const lines = await offerLines(offer, { liveItems: live });
    const left = await offerStockLeft(offer, { liveItems: live, now });
    const customerIds = [...new Set(lines.map((l) => l.customerId))];
    const customers = await Customer.find({ _id: { $in: customerIds } })
      .select('name phone assignedSalesman')
      .lean();
    const { ids, byId } = await salesmenByCustomer(customers, lines);

    const customerRows = customers
      .map((c) => {
        const own = lines.filter((l) => l.customerId === String(c._id));
        const s = summarize(own, now);
        return {
          customerId: c._id,
          name: c.name,
          phone: c.phone,
          salesmen: (ids.get(String(c._id)) || []).map((id) => byId.get(id)?.name).filter(Boolean),
          ...s,
          orders: new Set(own.filter((l) => !l.isReturn).map((l) => String(l.orderId))).size
        };
      })
      .filter((r) => r.discount > 0 || r.sheets > 0)
      .sort((a, b) => b.discount - a.discount);

    const total = summarize(lines, now);
    const movedById = new Map(total.byItem.map((r) => [r.itemId, r]));
    const itemRows = offer.items
      .map((i) => {
        const id = String(i.item);
        const moved = movedById.get(id);
        return {
          itemId: id,
          itemName: live.get(id)?.name || i.itemName,
          category: live.get(id)?.category ?? i.category,
          perSheet: i.discount,
          stock: live.get(id)?.quantity ?? null,
          offerStock: i.stock ?? null,
          offerLeft: left.get(id),
          sheets: moved?.sheets || 0,
          discount: moved?.discount || 0,
          customers: new Set(lines.filter((l) => l.itemId === id && l.quantity > 0).map((l) => l.customerId)).size
        };
      })
      .sort((a, b) => b.sheets - a.sheets || a.itemName.localeCompare(b.itemName));

    res.status(200).json({
      success: true,
      data: {
        offer: withStatus(offer, now),
        summary: { ...total, byItem: undefined, customers: customerRows.length },
        customers: customerRows,
        items: itemRows
      }
    });
  } catch (error) {
    console.error('Get offer report error:', error);
    fail(res, 500, 'Internal server error');
  }
};

// --- App (customers and salesmen) -------------------------------------------

// Offers the app shows: running, upcoming, and those ended in the last
// RECENT_DAYS days
const offersForApp = (now) =>
  Offer.find({ toDate: { $gte: new Date(now.getTime() - RECENT_DAYS * 86400000) } })
    .sort({ fromDate: -1 })
    .lean();

// An offer's items as the app lists them, narrowed to the categories open to
// the signed-in user (null: all). `stock` is the sheets still on offer; an
// item with none left is off a running offer.
const appItems = async (offer, live, allowed, now) => {
  const left = await offerStockLeft(offer, { liveItems: live, now });
  const running = offerStatus(offer, now) === 'active';
  return offer.items
    .map((i) => {
      const id = String(i.item);
      const item = live.get(id);
      return {
        itemId: id,
        name: item?.name || i.itemName,
        category: item?.category ?? i.category,
        discount: i.discount,
        stock: left.get(id)
      };
    })
    .filter((i) => allowed === null || allowed.includes(i.category || ''))
    .filter((i) => !running || i.stock > 0)
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
};

// For the app an offer is over at its last day, or once everything on it that
// this user could buy is sold
const appStatus = (offer, items, now) => {
  const status = offerStatus(offer, now);
  return status === 'active' && items.length === 0 ? 'ended' : status;
};

const offerHeader = (offer, items, now) => ({
  _id: offer._id,
  name: offer.name,
  note: offer.note || '',
  fromDate: offer.fromDate,
  toDate: offer.toDate,
  status: appStatus(offer, items, now)
});

// GET /api/offers/customer/my — signed-in customer: each offer's items, and
// what this shop saved on it (per item, and order by order). `thisMonth` is
// what they saved this calendar month over every offer.
exports.getMyOffersCustomer = async (req, res) => {
  try {
    const now = new Date();
    const customerId = String(req.user.id);
    const offers = await offersForApp(now);
    const live = await liveItemsFor(offers);
    const allowed = await allowedCategoryNames(ownCategoryScope(req.user) || {});

    const data = [];
    let thisMonth = 0;
    let total = 0;
    for (const offer of offers) {
      const lines = offerStatus(offer, now) === 'upcoming'
        ? []
        : await offerLines(offer, { customerIds: [customerId], liveItems: live });
      const s = summarize(lines, now);
      thisMonth += s.thisMonth;
      total += s.discount;
      const items = await appItems(offer, live, allowed, now);
      // An ended offer the shop got nothing from is of no more use to them
      if (appStatus(offer, items, now) === 'ended' && s.discount <= 0) continue;
      if (items.length === 0 && s.discount <= 0) continue;
      data.push({
        ...offerHeader(offer, items, now),
        items,
        savings: { ...s, lines: lines.map(publicLine) }
      });
    }

    res.status(200).json({ success: true, data: { thisMonth, total, offers: data } });
  } catch (error) {
    console.error('Get my offers (customer) error:', error);
    fail(res, 500, 'Internal server error');
  }
};

// GET /api/offers/salesman/my — signed-in salesman: each offer's items, and
// what each of their customers (assigned to them, or sold to by them in the
// offer) saved on it, per item and order by order
exports.getMyOffersSalesman = async (req, res) => {
  try {
    const now = new Date();
    const salesmanId = String(req.user.id);
    const offers = await offersForApp(now);
    const live = await liveItemsFor(offers);
    const allowed = await allowedCategoryNames(ownCategoryScope(req.user) || {});

    const data = [];
    let thisMonth = 0;
    let total = 0;
    for (const offer of offers) {
      const lines = offerStatus(offer, now) === 'upcoming' ? [] : await offerLines(offer, { liveItems: live });
      const customerIds = [...new Set(lines.map((l) => l.customerId))];
      const customers = await Customer.find({ _id: { $in: customerIds } })
        .select('name phone assignedSalesman')
        .lean();
      const { ids } = await salesmenByCustomer(customers, lines);

      const rows = customers
        .filter((c) => (ids.get(String(c._id)) || []).includes(salesmanId))
        .map((c) => {
          const own = lines.filter((l) => l.customerId === String(c._id));
          return {
            customerId: c._id,
            name: c.name,
            phone: c.phone,
            ...summarize(own, now),
            lines: own.map(publicLine)
          };
        })
        .filter((r) => r.discount > 0 || r.sheets > 0)
        .sort((a, b) => b.discount - a.discount);

      const offerTotal = rows.reduce((a, r) => a + r.discount, 0);
      const offerMonth = rows.reduce((a, r) => a + r.thisMonth, 0);
      thisMonth += offerMonth;
      total += offerTotal;
      const items = await appItems(offer, live, allowed, now);
      if (appStatus(offer, items, now) === 'ended' && rows.length === 0) continue;
      data.push({
        ...offerHeader(offer, items, now),
        items,
        summary: {
          discount: offerTotal,
          billed: rows.reduce((a, r) => a + r.billed, 0),
          pending: rows.reduce((a, r) => a + r.pending, 0),
          thisMonth: offerMonth,
          sheets: rows.reduce((a, r) => a + r.sheets, 0),
          customers: rows.length
        },
        customers: rows
      });
    }

    res.status(200).json({ success: true, data: { thisMonth, total, offers: data } });
  } catch (error) {
    console.error('Get my offers (salesman) error:', error);
    fail(res, 500, 'Internal server error');
  }
};
