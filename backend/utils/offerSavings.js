const mongoose = require('mongoose');
const Offer = require('../models/Offer');
const Order = require('../models/Order');
const Item = require('../models/Item');

// The discount customers get from a Mega Discount Sale offer, worked out from
// their sell orders — every sheet of an offer item on a sell order placed in
// the offer period gets the offer's discount.
//
// An order counts from the moment it is placed, so the customer sees the
// saving straight away. Until it is billed the saving is "pending"; once it
// is billed or delivered it is "billed". A cancelled order gives up its
// saving, and so do the lines sent back on a completed return order (charged
// to the offer the returned order counted in).
//
// Each item is on offer only for the stock it had when it was put on
// (`stock` on the offer item). Orders use that up in the order they were
// placed: one that runs past it gets the discount on the sheets still
// covered, later ones none. Cancelled orders give their sheets back to the
// offer; returned ones do not.

const BILLED_STATUSES = ['billed', 'delivered'];
const IST_OFFSET_MS = 330 * 60 * 1000;

// "YYYY-MM-DD" (or anything starting so) → start / end of that day, India time
const istDayStart = (day) => new Date(`${String(day).slice(0, 10)}T00:00:00.000+05:30`);
const istDayEnd = (day) => new Date(`${String(day).slice(0, 10)}T23:59:59.999+05:30`);
// The India-time calendar day / month of a date: "2026-12-19" / "2026-12"
const istDay = (date) => new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const istMonth = (date) => istDay(date).slice(0, 7);

const offerStatus = (offer, now = new Date()) => {
  if (now < offer.fromDate) return 'upcoming';
  if (now > offer.toDate) return 'ended';
  return 'active';
};

// Current item names, falling back to the stored ones for deleted items
const liveItemsFor = async (offers) => {
  const ids = [...new Set(offers.flatMap((o) => (o.items || []).map((i) => String(i.item))))];
  const items = await Item.find({ _id: { $in: ids } }).select('name category quantity').lean();
  return new Map(items.map((i) => [String(i._id), i]));
};

// Sheets of each item on sell orders placed from `from` to `to`, cancelled
// ones aside: Map(itemId -> sheets)
const orderedSheets = async (itemIds, from, to) => {
  if (itemIds.length === 0 || from > to) return new Map();
  const ids = itemIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  const rows = await Order.aggregate([
    {
      $match: {
        type: 'sell order',
        status: { $ne: 'cancelled' },
        createdAt: { $gte: from, $lte: to },
        'items.item': { $in: ids }
      }
    },
    { $unwind: '$items' },
    { $match: { 'items.item': { $in: ids } } },
    { $group: { _id: '$items.item', sheets: { $sum: '$items.quantity' } } }
  ]);
  return new Map(rows.map((r) => [String(r._id), r.sheets]));
};

// Sheets still on offer, per item of an offer: Map(itemId -> sheets). Never
// more than what is in stock; 0 means the item is off the offer. `raw` keeps
// the negative of what was sold past the offer stock.
const offerStockLeft = async (offer, { liveItems = null, now = new Date(), raw = false } = {}) => {
  const items = offer.items || [];
  const live = liveItems || (await liveItemsFor([offer]));
  const ordered = await orderedSheets(
    items.map((i) => i.item),
    offer.fromDate,
    now < offer.toDate ? now : offer.toDate
  );
  return new Map(
    items.map((i) => {
      const id = String(i.item);
      const inStock = live.get(id)?.quantity || 0;
      const covered = i.stock == null ? inStock : i.stock - (ordered.get(id) || 0);
      const left = Math.min(inStock, covered);
      return [id, raw ? left : Math.max(0, left)];
    })
  );
};

// Every discount line of an offer: one per offer item per order, and a
// negative one per offer item sent back on a completed return
//   { orderId, customerId, createdBy, createdByType, date, itemId, itemName,
//     category, quantity, perSheet, discount, billed, billNumber, isReturn }
// `quantity` counts only the sheets the offer covered. `customerIds` narrows
// the lines to those customers' orders.
const offerLines = async (offer, { customerIds = null, liveItems = null } = {}) => {
  const perSheet = new Map((offer.items || []).map((i) => [String(i.item), i]));
  if (perSheet.size === 0) return [];
  const live = liveItems || (await liveItemsFor([offer]));
  const nameOf = (id) => live.get(id)?.name || perSheet.get(id)?.itemName || 'Item';
  const categoryOf = (id) => live.get(id)?.category ?? perSheet.get(id)?.category ?? '';

  const match = {
    type: 'sell order',
    status: { $ne: 'cancelled' },
    createdAt: { $gte: offer.fromDate, $lte: offer.toDate },
    'items.item': { $in: [...perSheet.keys()].map((id) => new mongoose.Types.ObjectId(id)) }
  };

  // Everyone's orders, oldest first: what is left of the offer stock for one
  // customer depends on who ordered before them
  const allOrders = await Order.find(match)
    .select('customerName items createdAt createdBy createdByType status billNumber')
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const left = new Map(
    [...perSheet].map(([id, i]) => [id, i.stock == null ? Infinity : i.stock])
  );
  // orderId -> Map(itemId -> { ordered, covered })
  const coverage = new Map();
  for (const order of allOrders) {
    const byItem = new Map();
    for (const line of order.items || []) {
      const itemId = String(line.item);
      if (!perSheet.has(itemId) || !(line.quantity > 0)) continue;
      const covered = Math.min(line.quantity, left.get(itemId));
      left.set(itemId, left.get(itemId) - covered);
      const c = byItem.get(itemId) || { ordered: 0, covered: 0 };
      c.ordered += line.quantity;
      c.covered += covered;
      byItem.set(itemId, c);
    }
    coverage.set(String(order._id), byItem);
  }

  const wanted = customerIds && new Set(customerIds.map(String));
  const orders = allOrders.filter(
    (o) => o.customerName && (!wanted || wanted.has(String(o.customerName)))
  );

  const lines = [];
  for (const order of orders) {
    const billed = BILLED_STATUSES.includes(order.status);
    for (const [itemId, { covered }] of coverage.get(String(order._id))) {
      if (covered <= 0) continue;
      const offered = perSheet.get(itemId);
      lines.push({
        orderId: order._id,
        customerId: String(order.customerName),
        createdBy: order.createdBy ? String(order.createdBy) : null,
        createdByType: order.createdByType,
        date: order.createdAt,
        itemId,
        itemName: nameOf(itemId),
        category: categoryOf(itemId),
        quantity: covered,
        perSheet: offered.discount,
        discount: offered.discount * covered,
        status: order.status,
        billed,
        billNumber: order.billNumber || null,
        isReturn: false
      });
    }
  }

  if (orders.length > 0) {
    const byOrder = new Map(orders.map((o) => [String(o._id), o]));
    const returns = await Order.find({
      type: 'return order',
      status: 'completed',
      returnOf: { $in: orders.map((o) => o._id) }
    })
      .select('returnOf items createdAt')
      .lean();
    for (const ret of returns) {
      const sold = byOrder.get(String(ret.returnOf));
      if (!sold) continue;
      for (const line of ret.items || []) {
        const itemId = String(line.item);
        const offered = perSheet.get(itemId);
        const kept = coverage.get(String(sold._id)).get(itemId);
        if (!offered || !kept || !(line.quantity > 0)) continue;
        // Sheets bought past the offer stock are taken as returned first
        kept.ordered -= line.quantity;
        const back = kept.covered - Math.max(0, Math.min(kept.covered, kept.ordered));
        kept.covered -= back;
        if (back <= 0) continue;
        lines.push({
          orderId: ret._id,
          returnOf: sold._id,
          customerId: String(sold.customerName),
          createdBy: sold.createdBy ? String(sold.createdBy) : null,
          createdByType: sold.createdByType,
          date: ret.createdAt,
          itemId,
          itemName: nameOf(itemId),
          category: categoryOf(itemId),
          quantity: -back,
          perSheet: offered.discount,
          discount: -offered.discount * back,
          status: 'returned',
          billed: BILLED_STATUSES.includes(sold.status),
          billNumber: sold.billNumber || null,
          isReturn: true
        });
      }
    }
  }

  return lines.sort((a, b) => new Date(b.date) - new Date(a.date));
};

// Totals of some lines: rupees and sheets, split billed / pending, and per item
//   { discount, billed, pending, sheets, thisMonth, byItem: [...] }
const summarize = (lines, now = new Date()) => {
  const month = istMonth(now);
  const out = { discount: 0, billed: 0, pending: 0, sheets: 0, thisMonth: 0, byItem: [] };
  const byItem = new Map();
  for (const l of lines) {
    out.discount += l.discount;
    out.sheets += l.quantity;
    if (l.billed) out.billed += l.discount;
    else out.pending += l.discount;
    if (istMonth(l.date) === month) out.thisMonth += l.discount;
    if (!byItem.has(l.itemId)) {
      byItem.set(l.itemId, {
        itemId: l.itemId,
        itemName: l.itemName,
        category: l.category,
        perSheet: l.perSheet,
        sheets: 0,
        discount: 0
      });
    }
    const row = byItem.get(l.itemId);
    row.sheets += l.quantity;
    row.discount += l.discount;
  }
  // A return can only take back what was given
  for (const key of ['discount', 'billed', 'pending', 'thisMonth', 'sheets']) out[key] = Math.max(0, out[key]);
  out.byItem = [...byItem.values()]
    .map((r) => ({ ...r, sheets: Math.max(0, r.sheets), discount: Math.max(0, r.discount) }))
    .filter((r) => r.sheets > 0 || r.discount > 0)
    .sort((a, b) => b.discount - a.discount);
  return out;
};

// A line as the app shows it
const publicLine = (l) => ({
  orderId: l.orderId,
  date: l.date,
  itemId: l.itemId,
  itemName: l.itemName,
  category: l.category,
  quantity: l.quantity,
  perSheet: l.perSheet,
  discount: l.discount,
  status: l.status,
  billed: l.billed,
  billNumber: l.billNumber,
  isReturn: l.isReturn
});

// { itemId -> { offerId, name, discount, toDate } } for offers running now,
// less the items whose offer stock is sold.
// Overlapping offers on the same item are refused when saved; were there two
// anyway, the bigger discount is shown.
const activeOfferDiscounts = async (now = new Date()) => {
  const offers = await Offer.find({ fromDate: { $lte: now }, toDate: { $gte: now } })
    .select('name fromDate toDate items')
    .lean();
  const live = await liveItemsFor(offers);
  const out = new Map();
  for (const offer of offers) {
    const left = await offerStockLeft(offer, { liveItems: live, now });
    for (const i of offer.items || []) {
      const id = String(i.item);
      if (left.get(id) <= 0) continue;
      if (out.has(id) && out.get(id).discount >= i.discount) continue;
      out.set(id, { offerId: String(offer._id), name: offer.name, discount: i.discount, toDate: offer.toDate });
    }
  }
  return out;
};

// Whether an order that just moved these lines' stock took an item off a
// running offer (`sold`: its last offer sheet went) or put one back on (stock
// returned, say by a cancelled order) — the apps then have to reload their
// lists for the OFFER ribbon to follow
const offerItemsFlipped = async (lines, sold, now = new Date()) => {
  const moved = new Map();
  for (const l of lines) {
    const id = String(l.item?._id ?? l.item);
    moved.set(id, (moved.get(id) || 0) + (l.quantity || 0));
  }
  const offers = await Offer.find({
    fromDate: { $lte: now },
    toDate: { $gte: now },
    'items.item': { $in: [...moved.keys()] }
  }).lean();
  for (const offer of offers) {
    const items = offer.items.filter((i) => moved.has(String(i.item)));
    const left = await offerStockLeft({ ...offer, items }, { now, raw: true });
    for (const [id, sheets] of left) {
      const before = sold ? sheets + moved.get(id) : sheets - moved.get(id);
      if (before > 0 !== sheets > 0) return true;
    }
  }
  return false;
};

// Offers made before the offer stock was kept: work out, for those not over
// yet, what was in stock when they were made — today's stock, plus what was
// ordered and less what came in since. Never below what is already sold on
// offer, so nobody loses a discount they were shown. Runs at server start.
const migrateOfferStock = async (now = new Date()) => {
  const offers = await Offer.find({ toDate: { $gte: now }, 'items.stock': null });
  for (const offer of offers) {
    const missing = offer.items.filter((i) => i.stock == null);
    if (missing.length === 0) continue;
    const ids = missing.map((i) => i.item);
    const since = offer.createdAt < offer.fromDate ? offer.createdAt : offer.fromDate;
    const [live, ordered, inPeriod, received] = await Promise.all([
      liveItemsFor([offer]),
      orderedSheets(ids, since, now),
      orderedSheets(ids, offer.fromDate, now),
      Order.aggregate([
        {
          $match: {
            type: { $in: ['purchase order', 'return order'] },
            status: 'completed',
            updatedAt: { $gte: offer.createdAt },
            'items.item': { $in: ids }
          }
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: '$items.item',
            sheets: { $sum: { $ifNull: ['$items.restockQuantity', '$items.quantity'] } }
          }
        }
      ])
    ]);
    const cameIn = new Map(received.map((r) => [String(r._id), r.sheets]));
    for (const i of missing) {
      const id = String(i.item);
      i.stock = Math.max(
        inPeriod.get(id) || 0,
        (live.get(id)?.quantity || 0) + (ordered.get(id) || 0) - (cameIn.get(id) || 0)
      );
    }
    await offer.save();
    console.warn(`Offer "${offer.name}": set the offer stock of ${missing.length} item(s)`);
  }
};

module.exports = {
  istDayStart,
  istDayEnd,
  istDay,
  istMonth,
  offerStatus,
  liveItemsFor,
  orderedSheets,
  offerStockLeft,
  offerItemsFlipped,
  migrateOfferStock,
  offerLines,
  summarize,
  publicLine,
  activeOfferDiscounts
};
