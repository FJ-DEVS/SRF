const Item = require('../models/Item');
const Order = require('../models/Order');

// Items that haven't sold a single piece for a month or more. Shared by the
// non-moving stock report and the Mega Discount Sale item picker.
//
// "Sold" is a billed sale (a sell order now billed or delivered), dated by
// its bill date (orders billed before that was kept: the order date). An
// item that has never sold counts from the day it was added, so a new line
// isn't called non-moving before it has had the chance to sell.

const BILLED_STATUSES = ['billed', 'delivered'];

// Whole calendar months from `since` to `now`: 15 Aug → 14 Nov is 2, → 15 Nov is 3
const monthsBetween = (since, now) => {
  let n = (now.getFullYear() - since.getFullYear()) * 12 + now.getMonth() - since.getMonth();
  if (now.getDate() < since.getDate()) n -= 1;
  return Math.max(0, n);
};

// [{ item (lean, with `select` fields), last (Date|null), since, months }]
// for every item idle at least `minMonths` whole months
const listIdleItems = async ({
  now = new Date(),
  withEmpty = false,
  minMonths = 1,
  select = 'name category price quantity reorder checkLevel createdAt'
} = {}) => {
  const [lastSales, items] = await Promise.all([
    Order.aggregate([
      { $match: { type: 'sell order', status: { $in: BILLED_STATUSES } } },
      { $project: { items: 1, at: { $ifNull: ['$billedAt', '$createdAt'] } } },
      { $unwind: '$items' },
      { $match: { 'items.quantity': { $gt: 0 } } },
      { $group: { _id: '$items.item', last: { $max: '$at' } } }
    ]),
    Item.find(withEmpty ? {} : { quantity: { $gt: 0 } }).select(select).lean()
  ]);
  const lastSold = new Map(lastSales.map((s) => [String(s._id), s.last]));

  const idle = [];
  for (const item of items) {
    const last = lastSold.get(String(item._id)) || null;
    const since = last || item.createdAt || null;
    if (!since) continue;
    const months = monthsBetween(new Date(since), now);
    if (months < minMonths) continue;
    idle.push({ item, last, since, months });
  }
  return idle;
};

module.exports = { listIdleItems, monthsBetween, BILLED_STATUSES };
