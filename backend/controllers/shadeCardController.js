// Shade cards: the sample folders handed to customers, dealers, interior
// designers and others.
//
//  - The admin keeps the list of shade cards (0.8mm, 1mm, Acrylic …) and gives
//    each salesman an allocation: how many cards they may hand out.
//  - A salesman places a shade card order from the app — who it is for, where
//    to send it, which cards and how many. An order fits only while the cards
//    on the salesman's live orders stay within their allocation; cancelling an
//    order gives its cards back.
//  - Rollers pack and dispatch the orders, accounts managers see them and mark
//    them paid, and the admin sees and exports the lot.
const mongoose = require('mongoose');
const ShadeCard = require('../models/ShadeCard');
const ShadeCardOrder = require('../models/ShadeCardOrder');
const Salesman = require('../models/Salesman');
const Customer = require('../models/Customer');
const Cargo = require('../models/Cargo');
const { getIO } = require('../socket');
const { exact, findDuplicate } = require('../utils/duplicateCheck');
const { allowedCustomerIds, allowedCargoIds } = require('../utils/permissions');

const {
  SHADE_CARD_STATUSES,
  PAYMENT_STATUSES,
  DEFAULT_RECIPIENT_TYPES,
  END_CUSTOMER,
  nextOrderNumber
} = ShadeCardOrder;

// Steps staff move an order through; cancelling is separate
const DISPATCH_STATUSES = ['pending', 'packed', 'dispatched', 'delivered'];

const MAX_LINE_QUANTITY = 1000;

// Shown as the salesman on orders the admin places for the office
const OFFICE = 'Office';

const notify = () => {
  try {
    getIO().emit('shade_cards_updated');
  } catch (error) {
    console.error('Shade card socket emit error:', error.message);
  }
};

const fail = (res, status, message) => res.status(status).json({ success: false, message });

const serverError = (res, label, error) => {
  console.error(`${label} error:`, error);
  if (error.name === 'ValidationError') {
    const first = Object.values(error.errors)[0];
    return fail(res, 400, first?.message || error.message);
  }
  return fail(res, 500, 'Internal server error');
};

const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const actorName = (user) => user?.name || user?.username || user?.role || '';

// ── Shade card list (catalogue) ─────────────────────────────────────────────

exports.listShadeCards = async (req, res) => {
  try {
    const query = {};
    // Only the admin sees cards that are switched off
    if (req.user.role !== 'admin' || req.query.active === 'true') query.isActive = true;
    if (req.query.search) query.name = { $regex: escapeRegex(req.query.search), $options: 'i' };

    const cards = await ShadeCard.find(query).collation({ locale: 'en', numericOrdering: true }).sort({ name: 1 }).lean();
    res.status(200).json({ success: true, data: cards });
  } catch (error) {
    serverError(res, 'List shade cards', error);
  }
};

const duplicateCardMessage = (name) => `A shade card named "${text(name)}" already exists`;

exports.createShadeCard = async (req, res) => {
  try {
    const name = text(req.body.name);
    if (!name) return fail(res, 400, 'Shade card name is required');

    if (await findDuplicate(ShadeCard, { name: exact(name) })) {
      return fail(res, 400, duplicateCardMessage(name));
    }

    const card = await ShadeCard.create({
      name,
      description: text(req.body.description),
      isActive: req.body.isActive !== false
    });
    notify();
    res.status(201).json({ success: true, message: 'Shade card added', data: card });
  } catch (error) {
    serverError(res, 'Create shade card', error);
  }
};

exports.updateShadeCard = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Shade card not found');

    const update = {};
    if (req.body.name !== undefined) {
      const name = text(req.body.name);
      if (!name) return fail(res, 400, 'Shade card name is required');
      if (await findDuplicate(ShadeCard, { name: exact(name) }, req.params.id)) {
        return fail(res, 400, duplicateCardMessage(name));
      }
      update.name = name;
    }
    if (req.body.description !== undefined) update.description = text(req.body.description);
    if (req.body.isActive !== undefined) update.isActive = Boolean(req.body.isActive);

    const card = await ShadeCard.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!card) return fail(res, 404, 'Shade card not found');

    notify();
    res.status(200).json({ success: true, message: 'Shade card updated', data: card });
  } catch (error) {
    serverError(res, 'Update shade card', error);
  }
};

// Orders keep the card's name, so a deleted card still reads right on them
exports.deleteShadeCard = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Shade card not found');
    const card = await ShadeCard.findByIdAndDelete(req.params.id);
    if (!card) return fail(res, 404, 'Shade card not found');

    notify();
    res.status(200).json({ success: true, message: 'Shade card deleted' });
  } catch (error) {
    serverError(res, 'Delete shade card', error);
  }
};

// ── Allocations ─────────────────────────────────────────────────────────────

const allocationOf = (salesman) => {
  const quota = salesman.shadeCardQuota || 0;
  const used = salesman.shadeCardsUsed || 0;
  return { quota, used, remaining: Math.max(quota - used, 0) };
};

// Every salesman with their allocation (admin)
exports.listAllocations = async (req, res) => {
  try {
    const query = {};
    if (req.query.search) {
      const pattern = { $regex: escapeRegex(req.query.search), $options: 'i' };
      query.$or = [{ name: pattern }, { username: pattern }, { phone: pattern }];
    }

    const salesmen = await Salesman.find(query)
      .select('name username phone shadeCardQuota shadeCardsUsed')
      .sort({ name: 1 })
      .lean();

    res.status(200).json({
      success: true,
      data: salesmen.map((s) => ({
        _id: s._id,
        name: s.name,
        username: s.username,
        phone: s.phone,
        ...allocationOf(s)
      }))
    });
  } catch (error) {
    serverError(res, 'List shade card allocations', error);
  }
};

// Set how many shade cards a salesman has been given in all (admin). It can
// never drop below the cards already on their live orders.
exports.setAllocation = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.salesmanId)) return fail(res, 404, 'Salesman not found');

    const quota = Number(req.body.quota);
    if (!Number.isInteger(quota) || quota < 0 || quota > 1000000) {
      return fail(res, 400, 'Allocation must be a whole number, 0 or more');
    }

    const salesman = await Salesman.findOneAndUpdate(
      {
        _id: req.params.salesmanId,
        $expr: { $lte: [{ $ifNull: ['$shadeCardsUsed', 0] }, quota] }
      },
      { $set: { shadeCardQuota: quota } },
      { new: true }
    ).select('name username phone shadeCardQuota shadeCardsUsed');

    if (!salesman) {
      const existing = await Salesman.findById(req.params.salesmanId).select('shadeCardsUsed').lean();
      if (!existing) return fail(res, 404, 'Salesman not found');
      return fail(
        res,
        400,
        `This salesman already has ${existing.shadeCardsUsed} shade card(s) on orders — the allocation cannot be lower than that`
      );
    }

    notify();
    res.status(200).json({
      success: true,
      message: 'Allocation updated',
      data: { _id: salesman._id, name: salesman.name, username: salesman.username, phone: salesman.phone, ...allocationOf(salesman) }
    });
  } catch (error) {
    serverError(res, 'Set shade card allocation', error);
  }
};

// The signed-in salesman's own allocation
exports.myAllocation = async (req, res) => {
  try {
    const salesman = await Salesman.findById(req.user.id).select('shadeCardQuota shadeCardsUsed').lean();
    if (!salesman) return fail(res, 404, 'Salesman not found');
    res.status(200).json({ success: true, data: allocationOf(salesman) });
  } catch (error) {
    serverError(res, 'My shade card allocation', error);
  }
};

// ── Customer types ──────────────────────────────────────────────────────────

// The standard types, then every other type typed in on an earlier order
exports.listRecipientTypes = async (req, res) => {
  try {
    const used = await ShadeCardOrder.distinct('recipientType');
    const known = new Set(DEFAULT_RECIPIENT_TYPES.map((t) => t.toLowerCase()));
    const extra = [];
    for (const type of used) {
      const name = text(type);
      if (!name || known.has(name.toLowerCase())) continue;
      known.add(name.toLowerCase());
      extra.push(name);
    }
    extra.sort((a, b) => a.localeCompare(b));
    res.status(200).json({ success: true, data: [...DEFAULT_RECIPIENT_TYPES, ...extra] });
  } catch (error) {
    serverError(res, 'List shade card customer types', error);
  }
};

// A typed-in type matching a known one (any case) is stored as the known one,
// so "dealer" and "Dealer" stay one type in the reports
const canonicalType = async (raw) => {
  const type = text(raw);
  if (!type) return '';
  const standard = DEFAULT_RECIPIENT_TYPES.find((t) => t.toLowerCase() === type.toLowerCase());
  if (standard) return standard;
  const earlier = await ShadeCardOrder.findOne({ recipientType: exact(type) }).select('recipientType').lean();
  return earlier?.recipientType || type;
};

// ── Orders ──────────────────────────────────────────────────────────────────

// The filter shared by the order list, its export and the summary
const buildOrderQuery = (req) => {
  const { status, salesman, recipientType, paymentStatus, search, from, to } = req.query;
  const query = {};

  // A salesman sees only their own orders
  if (req.user.role === 'salesman') {
    query.salesman = req.user.id;
  } else if (salesman === 'office') {
    query.salesman = null;
  } else if (salesman && mongoose.isValidObjectId(salesman)) {
    query.salesman = salesman;
  }

  if (status && SHADE_CARD_STATUSES.includes(status)) query.status = status;
  else if (status === 'open') query.status = { $in: ['pending', 'packed', 'dispatched'] };
  else if (status === 'active') query.status = { $ne: 'cancelled' };

  if (paymentStatus && PAYMENT_STATUSES.includes(paymentStatus)) query.paymentStatus = paymentStatus;
  if (recipientType) query.recipientType = exact(recipientType);

  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [
      { orderNumber: pattern },
      { recipientName: pattern },
      { mobile: pattern },
      { town: pattern },
      { salesmanName: pattern },
      { productNumber: pattern }
    ];
  }

  const range = {};
  if (from) {
    const start = new Date(from);
    if (!Number.isNaN(start.getTime())) {
      start.setHours(0, 0, 0, 0);
      range.$gte = start;
    }
  }
  if (to) {
    const end = new Date(to);
    if (!Number.isNaN(end.getTime())) {
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
  }
  if (Object.keys(range).length) query.createdAt = range;

  return query;
};

exports.listOrders = async (req, res) => {
  try {
    const query = buildOrderQuery(req);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 1000);

    // Counts per status for the tab badges, ignoring the status filter itself
    const countQuery = { ...query };
    delete countQuery.status;

    const [orders, total, counts] = await Promise.all([
      ShadeCardOrder.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ShadeCardOrder.countDocuments(query),
      ShadeCardOrder.aggregate([
        { $match: castForAggregate(countQuery) },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ])
    ]);

    const statusCounts = Object.fromEntries(SHADE_CARD_STATUSES.map((s) => [s, 0]));
    for (const c of counts) statusCounts[c._id] = c.count;

    res.status(200).json({
      success: true,
      data: orders,
      statusCounts,
      pagination: { total, page, pages: Math.ceil(total / limit) }
    });
  } catch (error) {
    serverError(res, 'List shade card orders', error);
  }
};

// Aggregate pipelines do not cast ids the way find() does
const castForAggregate = (query) => {
  const out = { ...query };
  if (typeof out.salesman === 'string') out.salesman = new mongoose.Types.ObjectId(out.salesman);
  return out;
};

const canSee = (req, order) =>
  req.user.role !== 'salesman' || String(order.salesman) === String(req.user.id);

exports.getOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const order = await ShadeCardOrder.findById(req.params.id).lean();
    if (!order || !canSee(req, order)) return fail(res, 404, 'Order not found');
    res.status(200).json({ success: true, data: order });
  } catch (error) {
    serverError(res, 'Get shade card order', error);
  }
};

// The cards asked for, merged by card and checked against the active list
const resolveLines = async (rawItems) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: 'Pick at least one shade card' };
  }

  const byId = new Map();
  for (const raw of rawItems) {
    const id = text(raw?.shadeCard || raw?.shadeCardId || raw?.id);
    const quantity = Number(raw?.quantity);
    if (!mongoose.isValidObjectId(id)) return { error: 'A shade card on this order is not valid' };
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_LINE_QUANTITY) {
      return { error: 'Each quantity must be a whole number' };
    }
    if (quantity === 0) continue;
    byId.set(id, (byId.get(id) || 0) + quantity);
  }
  if (byId.size === 0) return { error: 'Pick at least one shade card' };

  const cards = await ShadeCard.find({ _id: { $in: [...byId.keys()] } }).lean();
  const cardById = new Map(cards.map((c) => [String(c._id), c]));

  const lines = [];
  for (const [id, quantity] of byId) {
    const card = cardById.get(id);
    if (!card) return { error: 'A shade card on this order no longer exists' };
    if (!card.isActive) return { error: `${card.name} is not available any more` };
    lines.push({ shadeCard: card._id, name: card.name, quantity });
  }
  return { lines, total: lines.reduce((sum, l) => sum + l.quantity, 0) };
};

// A salesman places a shade card order for themselves. The admin places one
// for a salesman — it uses that salesman's allocation — or, with no salesman,
// for the office, which uses no allocation at all.
exports.createOrder = async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  let salesmanId = isAdmin ? null : req.user.id;
  let reserved = 0;

  try {
    const body = req.body || {};

    if (isAdmin) {
      const chosen = text(body.salesman || body.salesmanId);
      if (chosen) {
        if (!mongoose.isValidObjectId(chosen)) return fail(res, 400, 'Salesman not found');
        salesmanId = chosen;
      }
    }

    const recipientType = await canonicalType(body.recipientType);
    if (!recipientType) return fail(res, 400, 'Choose the customer type');
    if (recipientType.length > 60) return fail(res, 400, 'Customer type is too long');

    let customer = null;
    let recipientName = text(body.recipientName);
    let mobile = text(body.mobile);

    if (recipientType === END_CUSTOMER) {
      const customerId = text(body.customer || body.customerId);
      if (!mongoose.isValidObjectId(customerId)) return fail(res, 400, 'Choose the customer');

      // A salesman is held to their own customers; the admin is not
      if (!isAdmin) {
        const allowed = await allowedCustomerIds(salesmanId);
        if (allowed && !allowed.map(String).includes(customerId)) {
          return fail(res, 403, 'You are not assigned to this customer');
        }
      }
      customer = await Customer.findById(customerId).select('name phone').lean();
      if (!customer) return fail(res, 400, 'Customer not found');
      recipientName = customer.name;
      if (!mobile) mobile = customer.phone || '';
    }

    if (!recipientName) return fail(res, 400, 'Enter the name');
    const town = text(body.town);
    if (!town) return fail(res, 400, 'Enter the town / locality');
    if (!mobile) return fail(res, 400, 'Enter the mobile number');
    if (!/^[+\d][\d\s-]{5,19}$/.test(mobile)) return fail(res, 400, 'Enter a valid mobile number');
    const address = text(body.address);
    if (!address) return fail(res, 400, 'Enter the full address for dispatch');

    const { lines, total, error } = await resolveLines(body.items);
    if (error) return fail(res, 400, error);

    let cargo = null;
    const cargoId = text(body.cargo || body.cargoId);
    if (cargoId) {
      if (!mongoose.isValidObjectId(cargoId)) return fail(res, 400, 'Cargo not found');
      const allowedCargos = await allowedCargoIds(req.user);
      if (allowedCargos && !allowedCargos.map(String).includes(cargoId)) {
        return fail(res, 403, 'You may not send orders by this cargo');
      }
      cargo = await Cargo.findById(cargoId).select('name').lean();
      if (!cargo) return fail(res, 400, 'Cargo not found');
    }

    // Take the cards out of the allocation in one step, so two orders sent at
    // once can never both squeeze into the last few cards. An office order
    // (admin, no salesman) has no allocation to take from.
    let salesman = null;
    if (salesmanId) {
      salesman = await Salesman.findOneAndUpdate(
        {
          _id: salesmanId,
          $expr: {
            $lte: [
              { $add: [{ $ifNull: ['$shadeCardsUsed', 0] }, total] },
              { $ifNull: ['$shadeCardQuota', 0] }
            ]
          }
        },
        { $inc: { shadeCardsUsed: total } },
        { new: true }
      ).select('name shadeCardQuota shadeCardsUsed');

      if (!salesman) {
        const current = await Salesman.findById(salesmanId).select('name shadeCardQuota shadeCardsUsed').lean();
        if (!current) return fail(res, 404, 'Salesman not found');
        const { quota, remaining } = allocationOf(current);
        const who = isAdmin ? `${current.name} has` : 'You have';
        return res.status(400).json({
          success: false,
          code: 'SHADE_CARD_LIMIT',
          message: quota === 0
            ? (isAdmin
              ? `No shade cards have been allocated to ${current.name} yet. Raise the allocation, or place it as an office order.`
              : 'No shade cards have been allocated to you yet. Please contact the admin.')
            : `${who} only ${remaining} shade card(s) left of ${quota}. This order needs ${total}.`,
          data: allocationOf(current)
        });
      }
      reserved = total;
    }

    const order = await ShadeCardOrder.create({
      orderNumber: await nextOrderNumber(),
      salesman: salesman?._id || null,
      salesmanName: salesman?.name || OFFICE,
      recipientType,
      customer: customer?._id || null,
      recipientName,
      town,
      mobile,
      address,
      productNumber: text(body.productNumber),
      items: lines,
      totalQuantity: total,
      cargo: cargo?._id || null,
      cargoName: cargo?.name || '',
      notes: text(body.notes),
      status: 'pending',
      statusHistory: [{
        status: 'pending',
        byRole: req.user.role,
        byName: isAdmin ? actorName(req.user) : salesman.name
      }]
    });
    reserved = 0;

    notify();
    res.status(201).json({
      success: true,
      message: 'Shade card order placed',
      data: order,
      allocation: salesman ? allocationOf(salesman) : null
    });
  } catch (error) {
    // The order never saved — give the cards back
    if (reserved && salesmanId) {
      await Salesman.updateOne({ _id: salesmanId }, { $inc: { shadeCardsUsed: -reserved } }).catch(() => {});
    }
    serverError(res, 'Create shade card order', error);
  }
};

// Office orders took no cards from anyone, so there is nothing to give back
const giveBack = async (order) => {
  if (!order.salesman) return;
  await Salesman.updateOne(
    { _id: order.salesman },
    [{ $set: { shadeCardsUsed: { $max: [{ $subtract: [{ $ifNull: ['$shadeCardsUsed', 0] }, order.totalQuantity] }, 0] } } }],
    { updatePipeline: true }
  );
};

// Move an order along: pending → packed → dispatched → delivered. Rollers,
// accounts managers and the admin may set any of these (to put a slip right);
// a cancelled order stays cancelled.
exports.updateStatus = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const status = text(req.body.status);
    if (!DISPATCH_STATUSES.includes(status)) return fail(res, 400, 'Invalid status');

    const order = await ShadeCardOrder.findOneAndUpdate(
      { _id: req.params.id, status: { $nin: ['cancelled', status] } },
      {
        $set: { status },
        $push: { statusHistory: { status, byRole: req.user.role, byName: actorName(req.user) } }
      },
      { new: true }
    );

    if (!order) {
      const existing = await ShadeCardOrder.findById(req.params.id).select('status').lean();
      if (!existing) return fail(res, 404, 'Order not found');
      if (existing.status === 'cancelled') return fail(res, 400, 'This order is cancelled');
      return fail(res, 400, `The order is already ${status}`);
    }

    notify();
    res.status(200).json({ success: true, message: `Marked ${status}`, data: order });
  } catch (error) {
    serverError(res, 'Update shade card order status', error);
  }
};

exports.updatePayment = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const paymentStatus = text(req.body.paymentStatus);
    if (!PAYMENT_STATUSES.includes(paymentStatus)) return fail(res, 400, 'Invalid payment status');

    const order = await ShadeCardOrder.findByIdAndUpdate(
      req.params.id,
      { $set: { paymentStatus } },
      { new: true }
    );
    if (!order) return fail(res, 404, 'Order not found');

    notify();
    res.status(200).json({ success: true, message: 'Payment status updated', data: order });
  } catch (error) {
    serverError(res, 'Update shade card payment status', error);
  }
};

// Cancel an order and give its cards back to the salesman. A salesman may
// cancel their own order while it is still pending; the admin may cancel any
// order that has not been delivered.
exports.cancelOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const isSalesman = req.user.role === 'salesman';

    const filter = { _id: req.params.id };
    if (isSalesman) {
      filter.salesman = req.user.id;
      filter.status = 'pending';
    } else {
      filter.status = { $in: ['pending', 'packed', 'dispatched'] };
    }

    const order = await ShadeCardOrder.findOneAndUpdate(
      filter,
      {
        $set: { status: 'cancelled' },
        $push: { statusHistory: { status: 'cancelled', byRole: req.user.role, byName: actorName(req.user) } }
      },
      { new: true }
    );

    if (!order) {
      const existing = await ShadeCardOrder.findById(req.params.id).select('status salesman').lean();
      if (!existing || !canSee(req, existing)) return fail(res, 404, 'Order not found');
      if (existing.status === 'cancelled') return fail(res, 400, 'This order is already cancelled');
      return fail(
        res,
        400,
        isSalesman
          ? 'This order is already being packed — ask the admin to cancel it'
          : 'A delivered order cannot be cancelled'
      );
    }

    await giveBack(order);

    notify();
    res.status(200).json({ success: true, message: 'Order cancelled', data: order });
  } catch (error) {
    serverError(res, 'Cancel shade card order', error);
  }
};

// Admin: remove an order altogether. Unless it was cancelled already, its
// cards go back to the salesman.
exports.deleteOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const order = await ShadeCardOrder.findByIdAndDelete(req.params.id);
    if (!order) return fail(res, 404, 'Order not found');

    if (order.status !== 'cancelled') await giveBack(order);

    notify();
    res.status(200).json({ success: true, message: 'Order deleted' });
  } catch (error) {
    serverError(res, 'Delete shade card order', error);
  }
};

// Totals across the filtered orders, cancelled ones left out: cards per shade
// card, per salesman, per customer type, and orders per status
exports.getSummary = async (req, res) => {
  try {
    const query = castForAggregate(buildOrderQuery(req));
    const live = { ...query };
    if (!live.status) live.status = { $ne: 'cancelled' };

    const [byCard, bySalesman, byType, byStatus, totals] = await Promise.all([
      ShadeCardOrder.aggregate([
        { $match: live },
        { $unwind: '$items' },
        { $group: { _id: '$items.name', quantity: { $sum: '$items.quantity' }, orders: { $sum: 1 } } },
        { $sort: { quantity: -1, _id: 1 } }
      ]),
      ShadeCardOrder.aggregate([
        { $match: live },
        {
          $group: {
            _id: '$salesman',
            name: { $last: '$salesmanName' },
            orders: { $sum: 1 },
            quantity: { $sum: '$totalQuantity' }
          }
        },
        { $sort: { quantity: -1, name: 1 } }
      ]),
      ShadeCardOrder.aggregate([
        { $match: live },
        { $group: { _id: '$recipientType', orders: { $sum: 1 }, quantity: { $sum: '$totalQuantity' } } },
        { $sort: { orders: -1, _id: 1 } }
      ]),
      ShadeCardOrder.aggregate([
        { $match: query },
        { $group: { _id: '$status', orders: { $sum: 1 }, quantity: { $sum: '$totalQuantity' } } }
      ]),
      ShadeCardOrder.aggregate([
        { $match: live },
        {
          $group: {
            _id: null,
            orders: { $sum: 1 },
            quantity: { $sum: '$totalQuantity' },
            paid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, 1, 0] } }
          }
        }
      ])
    ]);

    const statusTotals = Object.fromEntries(SHADE_CARD_STATUSES.map((s) => [s, { orders: 0, quantity: 0 }]));
    for (const s of byStatus) statusTotals[s._id] = { orders: s.orders, quantity: s.quantity };

    res.status(200).json({
      success: true,
      data: {
        totals: { orders: totals[0]?.orders || 0, quantity: totals[0]?.quantity || 0, paid: totals[0]?.paid || 0 },
        byCard: byCard.map((c) => ({ name: c._id, quantity: c.quantity, orders: c.orders })),
        bySalesman: bySalesman.map((s) => ({ salesman: s._id, name: s.name, orders: s.orders, quantity: s.quantity })),
        byType: byType.map((t) => ({ type: t._id, orders: t.orders, quantity: t.quantity })),
        byStatus: statusTotals
      }
    });
  } catch (error) {
    serverError(res, 'Shade card summary', error);
  }
};
