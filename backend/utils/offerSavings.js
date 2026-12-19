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

// Every discount line of an offer: one per offer item per order, and a
// negative one per offer item sent back on a completed return
//   { orderId, customerId, createdBy, createdByType, date, itemId, itemName,
//     category, quantity, perSheet, discount, billed, billNumber, isReturn }
// `customerIds` narrows it to those customers' orders.
const offerLines = async (offer, { customerIds = null, liveItems = null } = {}) => {
  const perSheet = new Map((offer.items || []).map((i) => [String(i.item), i]));
  if (perSheet.size === 0) return [];
  const live = liveItems || (await liveItemsFor([offer]));
  const nameOf = (id) => live.get(id)?.name || perSheet.get(id)?.itemName || 'Item';
  const categoryOf = (id) => live.get(id)?.category ?? perSheet.get(id)?.category ?? '';

  const match = {
    type: 'sell order',
    customerName: { $ne: null },
    status: { $ne: 'cancelled' },
    createdAt: { $gte: offer.fromDate, $lte: offer.toDate },
    'items.item': { $in: [...perSheet.keys()].map((id) => new mongoose.Types.ObjectId(id)) }
  };
  if (customerIds) match.customerName = { $in: customerIds };

  const orders = await Order.find(match)
    .select('customerName items createdAt createdBy createdByType status billNumber')
    .lean();

  const lines = [];
  for (const order of orders) {
    const billed = BILLED_STATUSES.includes(order.status);
    for (const line of order.items || []) {
      const itemId = String(line.item);
      const offered = perSheet.get(itemId);
      if (!offered || !(line.quantity > 0)) continue;
      lines.push({
        orderId: order._id,
        customerId: String(order.customerName),
        createdBy: order.createdBy ? String(order.createdBy) : null,
        createdByType: order.createdByType,
        date: order.createdAt,
        itemId,
        itemName: nameOf(itemId),
        category: categoryOf(itemId),
        quantity: line.quantity,
        perSheet: offered.discount,
        discount: offered.discount * line.quantity,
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
        if (!offered || !(line.quantity > 0)) continue;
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
          quantity: -line.quantity,
          perSheet: offered.discount,
          discount: -offered.discount * line.quantity,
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

// { itemId -> { offerId, name, discount, toDate } } for offers running now.
// Overlapping offers on the same item are refused when saved; were there two
// anyway, the bigger discount is shown.
const activeOfferDiscounts = async (now = new Date()) => {
  const offers = await Offer.find({ fromDate: { $lte: now }, toDate: { $gte: now } })
    .select('name toDate items')
    .lean();
  const out = new Map();
  for (const offer of offers) {
    for (const i of offer.items || []) {
      const id = String(i.item);
      if (out.has(id) && out.get(id).discount >= i.discount) continue;
      out.set(id, { offerId: String(offer._id), name: offer.name, discount: i.discount, toDate: offer.toDate });
    }
  }
  return out;
};

module.exports = {
  istDayStart,
  istDayEnd,
  istDay,
  istMonth,
  offerStatus,
  liveItemsFor,
  offerLines,
  summarize,
  publicLine,
  activeOfferDiscounts
};
