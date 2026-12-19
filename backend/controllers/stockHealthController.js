const { buildReorderContext, computeReorderRow } = require('../utils/reorder');
const { listIdleItems } = require('../utils/nonMoving');

// Non-moving stock: items that haven't sold a single piece for a month or
// more, with what they hold — pieces, value and reorder level — so slow lines
// can be cleared and their reorder levels brought down before more is bought.
// What counts as a sale: see utils/nonMoving.js.

const MAX_MONTHS = 6;

// GET /api/stock-health/non-moving — admin, investor
//   empty=1   also items with no stock (their reorder level may still buy more)
// items: every item not sold for a month or more, longest idle first:
//   { id, name, category, quantity, price, value, reorderLevel,
//     lastSoldAt, neverSold, idleSince, idleMonths (capped at 6, "6+") }
exports.getNonMoving = async (req, res) => {
  try {
    const now = new Date();
    const withEmpty = req.query.empty === '1' || req.query.empty === 'true';

    const idle = await listIdleItems({ now, withEmpty });

    // Reorder levels, as the reorder report works them out today
    const tracked = idle.filter((r) => r.item.reorder).map((r) => r.item);
    const ctx = tracked.length ? await buildReorderContext(tracked, now) : null;
    const levelOf = new Map(
      tracked.map((item) => [String(item._id), computeReorderRow(item, ctx).reorderLevel])
    );

    const out = idle
      .map(({ item, last, since, months }) => ({
        id: String(item._id),
        name: item.name,
        category: item.category || '',
        quantity: item.quantity || 0,
        price: item.price || 0,
        value: Math.round((item.quantity || 0) * (item.price || 0) * 100) / 100,
        reorderLevel: levelOf.get(String(item._id)) ?? null,
        lastSoldAt: last,
        neverSold: !last,
        idleSince: since,
        idleMonths: Math.min(months, MAX_MONTHS),
        idleDays: Math.floor((now - new Date(since)) / 86400000)
      }))
      .sort((a, b) => b.idleDays - a.idleDays || b.value - a.value);

    res.status(200).json({
      success: true,
      data: { asOf: now, maxMonths: MAX_MONTHS, withEmpty, items: out }
    });
  } catch (error) {
    console.error('Get non-moving stock error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};
