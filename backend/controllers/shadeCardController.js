// Shade cards: the sample folders handed to shops, contractors, interior
// designers, architects, customers and others.
//
//  - The admin keeps the list of shade cards (0.8mm, 1mm, Acrylic …) and gives
//    each salesman an allocation per card: how many of each they may hand out.
//  - A salesman places a shade card order from the app — who it is for, where
//    to send it, which cards and how many. An order fits only while each card
//    on the salesman's live orders stays within that card's allocation;
//    cancelling an order gives its cards back.
//  - Rollers pack and dispatch the orders, accounts managers see them and mark
//    them paid, and the admin sees and exports the lot.
const mongoose = require('mongoose');
const ShadeCard = require('../models/ShadeCard');
const ShadeCardOrder = require('../models/ShadeCardOrder');
const ShadeCardReceipt = require('../models/ShadeCardReceipt');
const { nextReceiptNumber } = ShadeCardReceipt;
const Salesman = require('../models/Salesman');
const Customer = require('../models/Customer');
const Cargo = require('../models/Cargo');
const { getIO } = require('../socket');
const { exact, findDuplicate } = require('../utils/duplicateCheck');
const { allowedCustomerIds, allowedCargoIds } = require('../utils/permissions');
const { activeRestrictionFor } = require('../utils/orderRestriction');

const {
  SHADE_CARD_STATUSES,
  PAYMENT_STATUSES,
  DEFAULT_RECIPIENT_TYPES,
  SHOP,
  LEGACY_SHOP_TYPES,
  nextOrderNumber
} = ShadeCardOrder;

// Steps staff move an order through; cancelling is separate
const DISPATCH_STATUSES = ['pending', 'to_pack', 'packed', 'dispatched', 'delivered'];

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

// A salesman's allocation, card by card, with the current card names. Cards
// that were deleted or hidden keep showing while any of them are still on
// live orders; totals add up every card.
const allocationOf = (salesman, cards) => {
  const entries = new Map((salesman.shadeCardAllocations || []).map((a) => [String(a.shadeCard), a]));
  const rows = [];
  for (const card of cards) {
    const a = entries.get(String(card._id));
    entries.delete(String(card._id));
    if (!card.isActive && !(a?.used > 0)) continue;
    const quota = a?.quota || 0;
    const used = a?.used || 0;
    rows.push({ shadeCard: card._id, name: card.name, isActive: card.isActive, quota, used, remaining: Math.max(quota - used, 0) });
  }
  const quota = rows.reduce((s, r) => s + r.quota, 0);
  const used = rows.reduce((s, r) => s + r.used, 0);
  return { cards: rows, quota, used, remaining: rows.reduce((s, r) => s + r.remaining, 0) };
};

const allCards = () =>
  ShadeCard.find().collation({ locale: 'en', numericOrdering: true }).sort({ name: 1 }).select('name isActive').lean();

const salesmanRow = (s, cards) => ({
  _id: s._id,
  name: s.name,
  username: s.username,
  phone: s.phone,
  ...allocationOf(s, cards)
});

// Every salesman with their allocation (admin)
exports.listAllocations = async (req, res) => {
  try {
    const query = {};
    if (req.query.search) {
      const pattern = { $regex: escapeRegex(req.query.search), $options: 'i' };
      query.$or = [{ name: pattern }, { username: pattern }, { phone: pattern }];
    }

    const [salesmen, cards] = await Promise.all([
      Salesman.find(query).select('name username phone shadeCardAllocations').sort({ name: 1 }).lean(),
      allCards()
    ]);

    res.status(200).json({ success: true, data: salesmen.map((s) => salesmanRow(s, cards)) });
  } catch (error) {
    serverError(res, 'List shade card allocations', error);
  }
};

// Set how many of each shade card a salesman has been given (admin).
// Body: { allocations: [{ shadeCard, quota }] } — cards left out keep what
// they have. A card's quota can never drop below what is already on orders.
exports.setAllocation = async (req, res) => {
  try {
    const salesmanId = req.params.salesmanId;
    if (!mongoose.isValidObjectId(salesmanId)) return fail(res, 404, 'Salesman not found');

    const raw = req.body.allocations;
    if (!Array.isArray(raw) || raw.length === 0) return fail(res, 400, 'Give at least one shade card allocation');

    const wanted = new Map();
    for (const a of raw) {
      const id = text(a?.shadeCard);
      const quota = Number(a?.quota);
      if (!mongoose.isValidObjectId(id)) return fail(res, 400, 'A shade card in the allocation is not valid');
      if (!Number.isInteger(quota) || quota < 0 || quota > 1000000) {
        return fail(res, 400, 'Each allocation must be a whole number, 0 or more');
      }
      wanted.set(id, quota);
    }

    const [salesman, cards] = await Promise.all([
      Salesman.findById(salesmanId).select('shadeCardAllocations').lean(),
      ShadeCard.find({ _id: { $in: [...wanted.keys()] } }).select('name').lean()
    ]);
    if (!salesman) return fail(res, 404, 'Salesman not found');
    const nameById = new Map(cards.map((c) => [String(c._id), c.name]));

    const current = new Map((salesman.shadeCardAllocations || []).map((a) => [String(a.shadeCard), a]));
    for (const [id, quota] of wanted) {
      if (!nameById.has(id)) return fail(res, 400, 'A shade card in the allocation no longer exists');
      const used = current.get(id)?.used || 0;
      if (quota < used) {
        return fail(res, 400, `${used} ${nameById.get(id)} card(s) are already on orders — its allocation cannot be lower than that`);
      }
    }

    // Allocations come out of the stock: raising one can't go past what is
    // free (in hand, not yet allocated to anyone). Lowering is always fine.
    const stock = await stockByCard();
    for (const [id, quota] of wanted) {
      const raise = quota - (current.get(id)?.quota || 0);
      const free = stock.get(id)?.free ?? 0;
      if (raise > 0 && raise > free) {
        return fail(
          res,
          400,
          free > 0
            ? `Only ${free} ${nameById.get(id)} free in stock — you can give at most ${free} more`
            : `No ${nameById.get(id)} free in stock. Add incoming shade cards on the Stock tab first.`
        );
      }
    }

    // One card at a time, each guarded so an order placed meanwhile can never
    // leave a card's quota below what is on orders
    for (const [id, quota] of wanted) {
      const cardId = new mongoose.Types.ObjectId(id);
      let done = await Salesman.updateOne(
        { _id: salesmanId, shadeCardAllocations: { $elemMatch: { shadeCard: cardId, used: { $lte: quota } } } },
        { $set: { 'shadeCardAllocations.$.quota': quota } }
      );
      if (done.matchedCount) continue;
      done = await Salesman.updateOne(
        { _id: salesmanId, 'shadeCardAllocations.shadeCard': { $ne: cardId } },
        { $push: { shadeCardAllocations: { shadeCard: cardId, quota, used: 0 } } }
      );
      if (!done.matchedCount) {
        return fail(res, 409, `${nameById.get(id)} was just ordered — reload and try again`);
      }
    }

    const [updated, every] = await Promise.all([
      Salesman.findById(salesmanId).select('name username phone shadeCardAllocations').lean(),
      allCards()
    ]);

    notify();
    res.status(200).json({ success: true, message: 'Allocation updated', data: salesmanRow(updated, every) });
  } catch (error) {
    serverError(res, 'Set shade card allocation', error);
  }
};

// The signed-in salesman's own allocation, card by card
exports.myAllocation = async (req, res) => {
  try {
    const [salesman, cards] = await Promise.all([
      Salesman.findById(req.user.id).select('shadeCardAllocations').lean(),
      allCards()
    ]);
    if (!salesman) return fail(res, 404, 'Salesman not found');
    res.status(200).json({ success: true, data: allocationOf(salesman, cards) });
  } catch (error) {
    serverError(res, 'My shade card allocation', error);
  }
};

// ── Customer types ──────────────────────────────────────────────────────────

const LEGACY_SHOP = new Set(LEGACY_SHOP_TYPES.map((t) => t.toLowerCase()));

// The standard types, then every other type typed in on an earlier order
exports.listRecipientTypes = async (req, res) => {
  try {
    const used = await ShadeCardOrder.distinct('recipientType');
    const known = new Set([...DEFAULT_RECIPIENT_TYPES.map((t) => t.toLowerCase()), ...LEGACY_SHOP]);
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
// so "shop" and "Shop" stay one type in the reports. The first version's
// "End Customer" and "Dealer" are now "Shop".
const canonicalType = async (raw) => {
  const type = text(raw);
  if (!type) return '';
  if (LEGACY_SHOP.has(type.toLowerCase())) return SHOP;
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

  // A salesman sees only their own orders; a shop signed into the app only
  // the shade cards going to it
  if (req.user.role === 'salesman') {
    query.salesman = req.user.id;
  } else if (req.user.role === 'customer') {
    query.customer = req.user.id;
  } else if (salesman === 'office') {
    query.salesman = null;
  } else if (salesman && mongoose.isValidObjectId(salesman)) {
    query.salesman = salesman;
  }

  if (status && SHADE_CARD_STATUSES.includes(status)) query.status = status;
  else if (status === 'open') query.status = { $in: ['requested', 'pending', 'to_pack', 'packed', 'dispatched'] };
  else if (status === 'active') query.status = { $ne: 'cancelled' };

  // Rollers only ever see what is sent to them to pack, and what they packed
  if (req.user.role === 'roller') {
    const theirs = ['to_pack', 'packed'];
    query.status = typeof query.status === 'string' && theirs.includes(query.status) ? query.status : { $in: theirs };
  }
  // A shop's request waits on the admin; accounts see it once approved
  if (req.user.role === 'accounts') {
    if (query.status === 'requested') query.status = '__none__';
    else if (!query.status) query.status = { $ne: 'requested' };
    else if (query.status.$in) query.status = { $in: query.status.$in.filter((s) => s !== 'requested') };
    else if (query.status.$ne) query.status = { $nin: ['cancelled', 'requested'] };
  }

  if (paymentStatus && PAYMENT_STATUSES.includes(paymentStatus)) query.paymentStatus = paymentStatus;
  if (recipientType) query.recipientType = exact(recipientType);

  // One cargo, or 'none' for orders with no cargo
  const { cargo, shadeCard } = req.query;
  if (cargo === 'none') query.cargo = null;
  else if (cargo && mongoose.isValidObjectId(cargo)) query.cargo = new mongoose.Types.ObjectId(cargo);
  // Orders that include one shade card
  if (shadeCard && mongoose.isValidObjectId(shadeCard)) query['items.shadeCard'] = new mongoose.Types.ObjectId(shadeCard);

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
    if (req.user.role === 'roller') countQuery.status = { $in: ['to_pack', 'packed'] };
    if (req.user.role === 'accounts') countQuery.status = { $ne: 'requested' };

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

    // The salesman's phone, for the dispatch declaration — read now, so a
    // changed number shows on orders placed before the change too
    const ids = [...new Set(orders.map((o) => o.salesman && String(o.salesman)).filter(Boolean))];
    if (ids.length && ['admin', 'accounts'].includes(req.user.role)) {
      const phones = new Map(
        (await Salesman.find({ _id: { $in: ids } }).select('phone').lean()).map((s) => [String(s._id), s.phone])
      );
      for (const o of orders) o.salesmanPhone = o.salesman ? phones.get(String(o.salesman)) || '' : '';
    }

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
  if (typeof out.customer === 'string') out.customer = new mongoose.Types.ObjectId(out.customer);
  return out;
};

const canSee = (req, order) => {
  if (req.user.role === 'salesman') return String(order.salesman) === String(req.user.id);
  if (req.user.role === 'customer') return String(order.customer) === String(req.user.id);
  return true;
};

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
// A shop signed into the app asks for shade cards for itself: that request
// takes no cards from anyone until the admin approves it (see approveOrder).
exports.createOrder = async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const isCustomer = req.user.role === 'customer';
  let salesmanId = isAdmin || isCustomer ? null : req.user.id;
  let reserved = null;

  try {
    const body = req.body || {};

    // Admin → Settings can close shade card orders for a while, apart from
    // ordinary orders. Salesmen and shops are turned away; the admin is not.
    const restriction = await activeRestrictionFor(req.user, 'shadeCard');
    if (restriction) {
      return res.status(403).json({
        success: false,
        code: 'ORDERING_PAUSED',
        message: restriction.message,
        from: restriction.from,
        to: restriction.to
      });
    }

    if (isAdmin) {
      const chosen = text(body.salesman || body.salesmanId);
      if (chosen) {
        if (!mongoose.isValidObjectId(chosen)) return fail(res, 400, 'Salesman not found');
        salesmanId = chosen;
      }
    }

    // A shop always asks for itself
    const recipientType = isCustomer ? SHOP : await canonicalType(body.recipientType);
    if (!recipientType) return fail(res, 400, 'Choose the customer type');
    if (recipientType.length > 60) return fail(res, 400, 'Customer type is too long');

    let customer = null;
    let recipientName = text(body.recipientName);
    let mobile = text(body.mobile);

    if (isCustomer) {
      customer = await Customer.findById(req.user.id).select('name phone assignedSalesman').lean();
      if (!customer) return fail(res, 404, 'Customer not found');
      recipientName = customer.name;
      if (!mobile) mobile = customer.phone || '';
    } else if (recipientType === SHOP) {
      // A shop is one of our customers, picked from the list
      const customerId = text(body.customer || body.customerId);
      if (!mongoose.isValidObjectId(customerId)) return fail(res, 400, 'Choose the shop from the customer list');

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

    const pincode = text(body.pincode);
    if (pincode && !/^\d{6}$/.test(pincode)) return fail(res, 400, 'Enter a 6-digit PIN code');

    // A shop's request: nothing is taken yet. It goes to the admin, naming the
    // shop's salesman, whose cards it will use once approved.
    if (isCustomer) {
      const assigned = customer.assignedSalesman
        ? await Salesman.findById(customer.assignedSalesman).select('name').lean()
        : null;
      const order = await ShadeCardOrder.create({
        orderNumber: await nextOrderNumber(),
        salesman: assigned?._id || null,
        salesmanName: assigned?.name || OFFICE,
        recipientType,
        customer: customer._id,
        recipientName,
        town,
        mobile,
        address,
        pincode,
        productNumber: text(body.productNumber),
        items: lines,
        totalQuantity: total,
        cargo: cargo?._id || null,
        cargoName: cargo?.name || '',
        notes: text(body.notes),
        status: 'requested',
        statusHistory: [{ status: 'requested', byRole: 'customer', byName: req.user.userName || req.user.name || customer.name }]
      });
      notify();
      return res.status(201).json({ success: true, message: 'Shade card request sent', data: order });
    }

    // Take the cards out of the allocation in one step, every card checked
    // against its own quota at once, so two orders sent together can never
    // both squeeze into the last few cards. An office order (admin, no
    // salesman) has no allocation to take from; it comes straight out of the
    // free stock instead.
    let salesman = null;
    if (!salesmanId) {
      const stock = await stockByCard();
      const short = lines.filter((l) => l.quantity > (stock.get(String(l.shadeCard))?.free ?? 0));
      if (short.length) {
        const detail = short
          .map((l) => `${Math.max(stock.get(String(l.shadeCard))?.free ?? 0, 0)} ${l.name}`)
          .join(', ');
        return fail(res, 400, `Not enough free stock for an office order — only ${detail} free`);
      }
    }
    if (salesmanId) {
      salesman = await reserveCards(salesmanId, lines);

      if (!salesman) {
        const [current, cards] = await Promise.all([
          Salesman.findById(salesmanId).select('name shadeCardAllocations').lean(),
          allCards()
        ]);
        if (!current) return fail(res, 404, 'Salesman not found');
        const allocation = allocationOf(current, cards);
        const byId = new Map(allocation.cards.map((c) => [String(c.shadeCard), c]));
        const short = lines
          .map((l) => ({ name: l.name, need: l.quantity, left: byId.get(String(l.shadeCard))?.remaining || 0 }))
          .filter((l) => l.need > l.left);
        const who = isAdmin ? `${current.name} has` : 'You have';
        const detail = short.map((l) => (l.left ? `only ${l.left} ${l.name} left (needs ${l.need})` : `no ${l.name} left`)).join(', ');
        return res.status(400).json({
          success: false,
          code: 'SHADE_CARD_LIMIT',
          message: allocation.quota === 0
            ? (isAdmin
              ? `No shade cards have been allocated to ${current.name} yet. Raise the allocation, or place it as an office order.`
              : 'No shade cards have been allocated to you yet. Please contact the admin.')
            : `${who} ${detail || 'not enough shade cards left'}.`,
          data: allocation
        });
      }
      reserved = lines;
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
      pincode,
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
    reserved = null;

    notify();
    res.status(201).json({
      success: true,
      message: 'Shade card order placed',
      data: order,
      allocation: salesman ? allocationOf(salesman, await allCards()) : null
    });
  } catch (error) {
    // The order never saved — give the cards back
    if (reserved && salesmanId) {
      await releaseCards(salesmanId, reserved).catch(() => {});
    }
    serverError(res, 'Create shade card order', error);
  }
};

// Take each line's cards out of the salesman's allocation for that card — all
// or nothing. Returns the updated salesman, or null when any card would go
// past its quota (a card with no allocation has a quota of 0).
const reserveCards = (salesmanId, lines) => {
  const fits = lines.map((l) => ({
    $let: {
      vars: {
        a: {
          $arrayElemAt: [{
            $filter: {
              input: { $ifNull: ['$shadeCardAllocations', []] },
              cond: { $eq: ['$$this.shadeCard', l.shadeCard] }
            }
          }, 0]
        }
      },
      in: { $lte: [{ $add: [{ $ifNull: ['$$a.used', 0] }, l.quantity] }, { $ifNull: ['$$a.quota', 0] }] }
    }
  }));
  const inc = {};
  const arrayFilters = [];
  lines.forEach((l, i) => {
    inc[`shadeCardAllocations.$[c${i}].used`] = l.quantity;
    arrayFilters.push({ [`c${i}.shadeCard`]: l.shadeCard });
  });
  return Salesman.findOneAndUpdate(
    { _id: salesmanId, $expr: { $and: fits } },
    { $inc: inc },
    { new: true, arrayFilters }
  ).select('name shadeCardAllocations').lean();
};

// Put each line's cards back into the salesman's allocation for that card
const releaseCards = async (salesmanId, lines) => {
  const live = lines.filter((l) => l.quantity > 0 && l.shadeCard);
  if (!live.length) return;
  const inc = {};
  const arrayFilters = [];
  live.forEach((l, i) => {
    inc[`shadeCardAllocations.$[c${i}].used`] = -l.quantity;
    arrayFilters.push({ [`c${i}.shadeCard`]: new mongoose.Types.ObjectId(String(l.shadeCard)) });
  });
  await Salesman.updateOne({ _id: salesmanId }, { $inc: inc }, { arrayFilters });
};

// Office orders took no cards from anyone, and neither has a shop's request
// that is still waiting for approval — nothing to give back for either.
// `order` is the order as it was before it was cancelled or deleted.
const giveBack = async (order) => {
  if (!order.salesman || order.status === 'requested' || order.status === 'cancelled') return;
  await releaseCards(order.salesman, order.items || []);
};

// POST /orders/:id/approve — admin: a shop's request goes ahead. Body:
// { salesman: <id> | 'office' } — whose cards it uses; left out, the
// salesman the shop is assigned to (named on the request). The cards come out
// of that salesman's allocation, or for the office out of the free stock,
// exactly as if the order had been placed then.
exports.approveOrder = async (req, res) => {
  let reservedFor = null;
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const order = await ShadeCardOrder.findById(req.params.id).lean();
    if (!order) return fail(res, 404, 'Order not found');
    if (order.status !== 'requested') return fail(res, 400, 'This request has already been dealt with');

    const choice = text(req.body?.salesman);
    let salesmanId = null;
    if (choice && choice !== 'office') {
      if (!mongoose.isValidObjectId(choice)) return fail(res, 400, 'Salesman not found');
      salesmanId = choice;
    } else if (!choice && order.salesman) {
      salesmanId = String(order.salesman);
    }

    const lines = order.items.map((i) => ({ shadeCard: i.shadeCard, name: i.name, quantity: i.quantity }));
    let salesman = null;
    if (salesmanId) {
      salesman = await reserveCards(salesmanId, lines);
      if (!salesman) {
        const [current, cards] = await Promise.all([
          Salesman.findById(salesmanId).select('name shadeCardAllocations').lean(),
          allCards()
        ]);
        if (!current) return fail(res, 404, 'Salesman not found');
        const byId = new Map(allocationOf(current, cards).cards.map((c) => [String(c.shadeCard), c]));
        const detail = lines
          .map((l) => ({ name: l.name, need: l.quantity, left: byId.get(String(l.shadeCard))?.remaining || 0 }))
          .filter((l) => l.need > l.left)
          .map((l) => (l.left ? `only ${l.left} ${l.name} left (needs ${l.need})` : `no ${l.name} left`))
          .join(', ');
        return res.status(400).json({
          success: false,
          code: 'SHADE_CARD_LIMIT',
          message: `${current.name} has ${detail || 'not enough shade cards left'}. Raise the allocation, or approve it as an office order.`
        });
      }
      reservedFor = salesmanId;
    } else {
      const stock = await stockByCard();
      const short = lines.filter((l) => l.quantity > (stock.get(String(l.shadeCard))?.free ?? 0));
      if (short.length) {
        const detail = short.map((l) => `${Math.max(stock.get(String(l.shadeCard))?.free ?? 0, 0)} ${l.name}`).join(', ');
        return fail(res, 400, `Not enough free stock for an office order — only ${detail} free`);
      }
    }

    const updated = await ShadeCardOrder.findOneAndUpdate(
      { _id: order._id, status: 'requested' },
      {
        $set: { status: 'pending', salesman: salesman?._id || null, salesmanName: salesman?.name || OFFICE },
        $push: { statusHistory: { status: 'pending', byRole: req.user.role, byName: actorName(req.user) } }
      },
      { new: true }
    );
    if (!updated) {
      if (reservedFor) await releaseCards(reservedFor, lines).catch(() => {});
      return fail(res, 409, 'This request was changed meanwhile — reload and try again');
    }
    reservedFor = null;

    notify();
    res.status(200).json({ success: true, message: 'Request approved', data: updated });
  } catch (error) {
    serverError(res, 'Approve shade card request', error);
  }
};

// PUT /orders/:id — admin: put right the details of an order (who it is for,
// where it goes, cargo, notes, boxes). The cards on it are not changed here:
// cancel and place it again for that, so allocations and stock stay right.
exports.updateOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const order = await ShadeCardOrder.findById(req.params.id);
    if (!order) return fail(res, 404, 'Order not found');
    const body = req.body || {};

    if (body.recipientType !== undefined) {
      const type = await canonicalType(body.recipientType);
      if (!type) return fail(res, 400, 'Choose the customer type');
      if (type.length > 60) return fail(res, 400, 'Customer type is too long');
      order.recipientType = type;
    }
    if (order.recipientType === SHOP && text(body.customer)) {
      const customerId = text(body.customer);
      if (!mongoose.isValidObjectId(customerId)) return fail(res, 400, 'Choose the shop from the customer list');
      const customer = await Customer.findById(customerId).select('name').lean();
      if (!customer) return fail(res, 400, 'Customer not found');
      order.customer = customer._id;
      order.recipientName = customer.name;
    } else if (order.recipientType === SHOP && !order.customer) {
      // A shop from before shops were picked from the list (a Dealer order)
      // keeps a typed-in name until it is linked to one
      if (body.recipientName !== undefined) {
        const name = text(body.recipientName);
        if (!name) return fail(res, 400, 'Enter the name');
        order.recipientName = name;
      }
    } else if (order.recipientType !== SHOP) {
      if (body.recipientName !== undefined) {
        const name = text(body.recipientName);
        if (!name) return fail(res, 400, 'Enter the name');
        order.recipientName = name;
      }
      // A shop's own request keeps its shop; anything else is no longer one
      if (body.recipientType !== undefined) order.customer = null;
    }

    for (const [key, label] of [['town', 'town / locality'], ['mobile', 'mobile number'], ['address', 'full address']]) {
      if (body[key] !== undefined) {
        const value = text(body[key]);
        if (!value) return fail(res, 400, `Enter the ${label}`);
        order[key] = value;
      }
    }
    if (!/^[+\d][\d\s-]{5,19}$/.test(order.mobile)) return fail(res, 400, 'Enter a valid mobile number');
    if (body.pincode !== undefined) {
      const pincode = text(body.pincode);
      if (pincode && !/^\d{6}$/.test(pincode)) return fail(res, 400, 'Enter a 6-digit PIN code');
      order.pincode = pincode;
    }
    if (body.productNumber !== undefined) order.productNumber = text(body.productNumber);
    if (body.notes !== undefined) order.notes = text(body.notes);
    if (body.cargo !== undefined) {
      const cargoId = text(body.cargo);
      if (!cargoId) {
        order.cargo = null;
        order.cargoName = '';
      } else {
        if (!mongoose.isValidObjectId(cargoId)) return fail(res, 400, 'Cargo not found');
        const cargo = await Cargo.findById(cargoId).select('name').lean();
        if (!cargo) return fail(res, 400, 'Cargo not found');
        order.cargo = cargo._id;
        order.cargoName = cargo.name;
      }
    }
    if (body.boxes !== undefined) {
      if (body.boxes === null || body.boxes === '') order.boxes = null;
      else {
        const boxes = Number(body.boxes);
        if (!Number.isInteger(boxes) || boxes < 1 || boxes > 500) return fail(res, 400, 'Boxes must be a whole number, 1 or more');
        order.boxes = boxes;
      }
    }

    await order.save();
    notify();
    res.status(200).json({ success: true, message: 'Order updated', data: order });
  } catch (error) {
    serverError(res, 'Update shade card order', error);
  }
};

// Move an order along, as a sell order moves:
//   pending → to_pack           the accounts manager sends it to be packed
//   to_pack → packed            a roller packs it
//   packed → dispatched → delivered   the accounts manager
// Each may also step back one of their own moves to put a slip right. The
// admin may set any step. A cancelled order stays cancelled.
const STATUS_MOVES = {
  roller: { to_pack: ['packed'], packed: ['to_pack'] },
  accounts: {
    pending: ['to_pack'],
    to_pack: ['pending'],
    packed: ['dispatched'],
    dispatched: ['delivered', 'packed'],
    delivered: ['dispatched']
  }
};

exports.updateStatus = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const status = text(req.body.status);
    if (!DISPATCH_STATUSES.includes(status)) return fail(res, 400, 'Invalid status');

    // The steps this user may move an order from, to reach `status`
    let from = DISPATCH_STATUSES.filter((s) => s !== status);
    const moves = STATUS_MOVES[req.user.role];
    if (moves) {
      from = Object.keys(moves).filter((s) => moves[s].includes(status));
      if (!from.length) return fail(res, 403, 'You cannot set this status');
    }

    // Marking it packed may say how many boxes it went into
    const set = { status };
    if (status === 'packed' && req.body.boxes !== undefined && req.body.boxes !== null) {
      const boxes = Number(req.body.boxes);
      if (!Number.isInteger(boxes) || boxes < 1 || boxes > 500) return fail(res, 400, 'Boxes must be a whole number, 1 or more');
      set.boxes = boxes;
    }

    const order = await ShadeCardOrder.findOneAndUpdate(
      { _id: req.params.id, status: { $in: from } },
      {
        $set: set,
        $push: { statusHistory: { status, byRole: req.user.role, byName: actorName(req.user) } }
      },
      { new: true }
    );

    if (!order) {
      const existing = await ShadeCardOrder.findById(req.params.id).select('status').lean();
      if (!existing) return fail(res, 404, 'Order not found');
      if (existing.status === 'cancelled') return fail(res, 400, 'This order is cancelled');
      if (existing.status === status) return fail(res, 400, `The order is already ${status.replace('_', ' ')}`);
      return fail(res, 400, `This order is ${existing.status.replace('_', ' ')} — it can't be marked ${status.replace('_', ' ')} from here`);
    }

    notify();
    res.status(200).json({ success: true, message: `Marked ${status.replace("_", " ")}`, data: order });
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
// cancel their own order while it is still pending, and a shop its own
// request while it waits for approval; the admin may cancel (or turn down)
// any order that has not been delivered.
exports.cancelOrder = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Order not found');
    const role = req.user.role;

    const filter = { _id: req.params.id };
    if (role === 'salesman') {
      filter.salesman = req.user.id;
      filter.status = 'pending';
    } else if (role === 'customer') {
      filter.customer = req.user.id;
      filter.status = 'requested';
    } else {
      filter.status = { $in: ['requested', 'pending', 'to_pack', 'packed', 'dispatched'] };
    }

    // The order as it was, so we know whether it had taken any cards
    const before = await ShadeCardOrder.findOneAndUpdate(
      filter,
      {
        $set: { status: 'cancelled' },
        $push: { statusHistory: { status: 'cancelled', byRole: role, byName: actorName(req.user) } }
      },
      { new: false }
    );

    if (!before) {
      const existing = await ShadeCardOrder.findById(req.params.id).select('status salesman customer').lean();
      if (!existing || !canSee(req, existing)) return fail(res, 404, 'Order not found');
      if (existing.status === 'cancelled') return fail(res, 400, 'This order is already cancelled');
      return fail(
        res,
        400,
        role === 'salesman' || role === 'customer'
          ? 'This order is already being handled — ask the office to cancel it'
          : 'A delivered order cannot be cancelled'
      );
    }

    await giveBack(before);
    const order = await ShadeCardOrder.findById(before._id).lean();

    notify();
    res.status(200).json({ success: true, message: before.status !== 'requested' ? 'Order cancelled' : role === 'customer' ? 'Request cancelled' : 'Request turned down', data: order });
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

    await giveBack(order);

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
    if (!live.status) live.status = { $nin: ['cancelled', 'requested'] };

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

// ── Stock ───────────────────────────────────────────────────────────────────

// Per card: what has come in, what is on live orders, what is in hand, what is
// allocated to salesmen and not yet ordered, and what is free to allocate (or
// to send on an office order). Map(cardId → row).
const stockByCard = async () => {
  const [cards, received, onOrders, allocated] = await Promise.all([
    allCards(),
    ShadeCardReceipt.aggregate([
      { $unwind: '$items' },
      { $group: { _id: '$items.shadeCard', quantity: { $sum: '$items.quantity' } } }
    ]),
    ShadeCardOrder.aggregate([
      { $match: { status: { $nin: ['cancelled', 'requested'] } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.shadeCard', quantity: { $sum: '$items.quantity' } } }
    ]),
    Salesman.aggregate([
      { $unwind: '$shadeCardAllocations' },
      {
        $group: {
          _id: '$shadeCardAllocations.shadeCard',
          quantity: {
            $sum: {
              $max: [{ $subtract: [
                { $ifNull: ['$shadeCardAllocations.quota', 0] },
                { $ifNull: ['$shadeCardAllocations.used', 0] }
              ] }, 0]
            }
          }
        }
      }
    ])
  ]);
  const map = (rows) => new Map(rows.map((r) => [String(r._id), r.quantity]));
  const [inMap, outMap, allocMap] = [map(received), map(onOrders), map(allocated)];

  const out = new Map();
  for (const card of cards) {
    const id = String(card._id);
    const row = {
      shadeCard: card._id,
      name: card.name,
      isActive: card.isActive,
      received: inMap.get(id) || 0,
      onOrders: outMap.get(id) || 0,
      allocated: allocMap.get(id) || 0
    };
    row.inHand = row.received - row.onOrders;
    row.free = row.inHand - row.allocated;
    out.set(id, row);
  }
  return out;
};

// GET /stock — every card's stock (admin)
exports.getStock = async (req, res) => {
  try {
    const stock = await stockByCard();
    res.status(200).json({
      success: true,
      data: [...stock.values()].filter((r) => r.isActive || r.received || r.onOrders || r.allocated)
    });
  } catch (error) {
    serverError(res, 'Shade card stock', error);
  }
};

// GET /receipts — shade cards that came in, newest first (admin)
exports.listReceipts = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 500);
    const [rows, total] = await Promise.all([
      ShadeCardReceipt.find().sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      ShadeCardReceipt.countDocuments()
    ]);
    res.status(200).json({ success: true, data: rows, pagination: { total, page, pages: Math.ceil(total / limit) } });
  } catch (error) {
    serverError(res, 'List shade card receipts', error);
  }
};

// POST /receipts — shade cards came in (admin). Body: { date, supplier,
// notes, items: [{ shadeCard, quantity }] }. Hidden cards can be received too.
exports.createReceipt = async (req, res) => {
  try {
    const body = req.body || {};
    if (!Array.isArray(body.items) || !body.items.length) return fail(res, 400, 'Add at least one shade card');

    const byId = new Map();
    for (const raw of body.items) {
      const id = text(raw?.shadeCard);
      const quantity = Number(raw?.quantity);
      if (!mongoose.isValidObjectId(id)) return fail(res, 400, 'A shade card in this entry is not valid');
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > 1000000) {
        return fail(res, 400, 'Each quantity must be a whole number');
      }
      if (quantity) byId.set(id, (byId.get(id) || 0) + quantity);
    }
    if (!byId.size) return fail(res, 400, 'Add at least one shade card');

    const cards = await ShadeCard.find({ _id: { $in: [...byId.keys()] } }).select('name').lean();
    if (cards.length !== byId.size) return fail(res, 400, 'A shade card in this entry no longer exists');
    const items = cards.map((c) => ({ shadeCard: c._id, name: c.name, quantity: byId.get(String(c._id)) }));

    let date = new Date();
    if (body.date) {
      date = new Date(body.date);
      if (Number.isNaN(date.getTime())) return fail(res, 400, 'Invalid date');
    }

    const receipt = await ShadeCardReceipt.create({
      receiptNumber: await nextReceiptNumber(),
      date,
      supplier: text(body.supplier),
      notes: text(body.notes),
      items,
      totalQuantity: items.reduce((s, i) => s + i.quantity, 0),
      createdBy: actorName(req.user)
    });
    notify();
    res.status(201).json({ success: true, message: 'Incoming shade cards added', data: receipt });
  } catch (error) {
    serverError(res, 'Create shade card receipt', error);
  }
};

// DELETE /receipts/:id — an entry made by mistake (admin)
exports.deleteReceipt = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'Entry not found');
    const receipt = await ShadeCardReceipt.findByIdAndDelete(req.params.id);
    if (!receipt) return fail(res, 404, 'Entry not found');
    notify();
    res.status(200).json({ success: true, message: 'Entry deleted' });
  } catch (error) {
    serverError(res, 'Delete shade card receipt', error);
  }
};
