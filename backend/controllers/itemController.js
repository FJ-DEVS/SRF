const mongoose = require('mongoose');
const Item = require('../models/Item');
const Order = require('../models/Order');
const { getIO } = require('../socket');
const { applySort } = require('../utils/listSort');
const { itemNameKeyStages, ITEM_NAME_SORTS, ITEM_NAME_SORT_FIELDS } = require('../utils/itemNameSort');
const { parseCheckLevel, categoryCheckLevels, decorateCheckLevel, belowCheckLevelQuery } =
  require('../utils/checkLevel');
const {
  findDuplicate, itemDuplicateQuery, itemDuplicateKey, itemIdentityUnchanged, itemDuplicateMessage
} = require('../utils/duplicateCheck');
const { allowedCategoryNames, ownCategoryScope, visibleStockFields } = require('../utils/permissions');
const { activeOfferDiscounts } = require('../utils/offerSavings');

// Escape user input before using it inside a regex
const escapeRegex = (str = '') => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Create item
exports.createItem = async (req, res) => {
  try {
    const { name, price, quantity, category, checkLevel } = req.body;

    // Same name inside the same category is the same item
    if (name && String(name).trim()) {
      const clash = await findDuplicate(Item, itemDuplicateQuery(name, category));
      if (clash) {
        return res.status(400).json({
          success: false,
          message: itemDuplicateMessage(name, category)
        });
      }
    }

    const item = new Item({
      name,
      price,
      quantity,
      category,
      checkLevel: parseCheckLevel(checkLevel) ?? null
    });

    await item.save();

    getIO().emit('items_updated');

    res.status(201).json({
      success: true,
      message: 'Item created successfully',
      data: item
    });

  } catch (error) {
    console.error('Create item error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message || 'Internal server error' 
    });
  }
};

// One page of a filtered item list. The "Item A–Z" sorts work on keys derived
// from the name, so they run as an aggregation; every other sort is a plain find.
// fields: optional space-separated list to return, as for .select()
const findItemsPage = (query, sort, skip, limit, fields) => {
  if (ITEM_NAME_SORTS[sort]) {
    return Item.aggregate([
      { $match: query },
      ...itemNameKeyStages('$name'),
      { $sort: { ...ITEM_NAME_SORTS[sort], _id: 1 } },
      { $skip: skip },
      { $limit: limit },
      fields
        ? { $project: Object.fromEntries(fields.split(' ').map((f) => [f, 1])) }
        : { $unset: ITEM_NAME_SORT_FIELDS }
    ]);
  }
  const find = Item.find(query).lean();
  if (fields) find.select(fields);
  return applySort(find, sort).skip(skip).limit(limit);
};
// The reorder pages list items with the same filters and sorts
exports.findItemsPage = findItemsPage;

// Get all items
exports.getAllItems = async (req, res) => {
  try {
    const { search, category, sort, stockState, page = 1, limit = 10 } = req.query;

    const conditions = [];

    if (search) {
      conditions.push({
        $or: [
          { name: { $regex: escapeRegex(search), $options: 'i' } },
          { category: { $regex: escapeRegex(search), $options: 'i' } }
        ]
      });
    }

    // Category filter — strictly the category field. It used to fall back to a
    // name match for items that carried the size in their name, but that made
    // "2mm" pull in "0.72mm" and "1.2mm". Every item now stores its category.
    if (category) {
      conditions.push({ category });
    }

    // Stock health filter — "below" / "above" the effective check level
    const levelsByCategory = await categoryCheckLevels();
    if (stockState === 'below' || stockState === 'above') {
      const below = belowCheckLevelQuery(levelsByCategory);
      conditions.push(stockState === 'below' ? below : { $nor: [below] });
    }

    const query = conditions.length ? { $and: conditions } : {};
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const items = await findItemsPage(query, sort, skip, parseInt(limit));

    const total = await Item.countDocuments(query);

    res.status(200).json({
      success: true,
      data: items.map((item) => decorateCheckLevel(item, levelsByCategory)),
      pagination: {
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
      }
    });

  } catch (error) {
    console.error('Get items error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
};

// Get single item
exports.getItem = async (req, res) => {
  try {
    const item = await Item.findById(req.params.id);
    
    if (!item) {
      return res.status(404).json({ 
        success: false, 
        message: 'Item not found' 
      });
    }

    res.status(200).json({
      success: true,
      data: item
    });

  } catch (error) {
    console.error('Get item error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
};

// Update item
exports.updateItem = async (req, res) => {
  try {
    const { name, price, quantity, category, checkLevel } = req.body;

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (price !== undefined) updateData.price = price;
    if (quantity !== undefined) updateData.quantity = quantity;
    if (category !== undefined) updateData.category = category;
    const parsedCheckLevel = parseCheckLevel(checkLevel);
    if (parsedCheckLevel !== undefined) updateData.checkLevel = parsedCheckLevel;

    // A rename or a category move must not land on an item that already exists
    if (updateData.name !== undefined || updateData.category !== undefined) {
      const current = await Item.findById(req.params.id);
      if (!current) {
        return res.status(404).json({
          success: false,
          message: 'Item not found'
        });
      }

      const nextName = updateData.name !== undefined ? updateData.name : current.name;
      const nextCategory =
        updateData.category !== undefined ? updateData.category : current.category;

      // Re-sending the same name/category is a price or stock edit, not a rename
      if (!itemIdentityUnchanged(nextName, nextCategory, current)) {
        const clash = await findDuplicate(
          Item,
          itemDuplicateQuery(nextName, nextCategory),
          current._id
        );
        if (clash) {
          return res.status(400).json({
            success: false,
            message: itemDuplicateMessage(nextName, nextCategory)
          });
        }
      }
    }

    const item = await Item.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!item) {
      return res.status(404).json({ 
        success: false, 
        message: 'Item not found' 
      });
    }

    getIO().emit('items_updated');

    res.status(200).json({
      success: true,
      message: 'Item updated successfully',
      data: item
    });

  } catch (error) {
    console.error('Update item error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message || 'Internal server error' 
    });
  }
};

// An item as a user who may read only some stock fields gets it: the stock
// count goes with everything worked out from it (the check level and whether
// stock is below it), the rate on its own
const withStockFields = (item, fields) => {
  const out = { ...item };
  if (!fields.quantity) {
    for (const key of ['quantity', 'checkLevel', 'effectiveCheckLevel', 'belowCheckLevel']) delete out[key];
  }
  if (!fields.price) delete out.price;
  return out;
};

// Items in a Mega Discount Sale running now carry `offer: { offerId, name,
// discount, toDate }` — rupees off a sheet — for the people who order them:
// customers and salesmen. Others are not shown the offer.
const offerTagsFor = (user) =>
  ['customer', 'salesman'].includes(user?.role) ? activeOfferDiscounts() : Promise.resolve(null);
const withOffer = (item, offers) => {
  const offer = offers?.get(String(item._id));
  return offer ? { ...item, offer } : item;
};

// Get all items (salesman / customer / viewer / roller access)
exports.getItemsForSalesman = async (req, res) => {
  try {
    const { search, category, page = 1, limit = 10 } = req.query;
    let { sort } = req.query;

    const conditions = [];

    // A salesman sees only the categories they may sell, a customer only
    // those that may be sold to them, a viewer only those they may view. The
    // customer's own list limits only what the customer orders in the app,
    // not what a salesman orders for them, so ?customer= does not narrow this.
    const scope = ownCategoryScope(req.user);
    if (scope) {
      const allowed = await allowedCategoryNames(scope);
      if (allowed) conditions.push({ category: { $in: allowed } });
    }

    // A viewer may be shown the stock count, the rate, or both. A field they
    // may not read is left out — and cannot be sorted by either, since the
    // order would give it away.
    const fields = await visibleStockFields(req.user);
    if ((!fields.price && /^price_/.test(sort)) || (!fields.quantity && /^qty_/.test(sort))) {
      sort = undefined;
    }

    if (search) {
      conditions.push({
        $or: [
          { name: { $regex: escapeRegex(search), $options: 'i' } },
          { category: { $regex: escapeRegex(search), $options: 'i' } }
        ]
      });
    }

    if (category) {
      conditions.push({ category });
    }

    const query = conditions.length ? { $and: conditions } : {};
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const levelsByCategory = await categoryCheckLevels();

    const items = await findItemsPage(
      query, sort, skip, parseInt(limit), 'name price quantity category checkLevel createdAt'
    );

    const total = await Item.countDocuments(query);
    const offers = await offerTagsFor(req.user);

    res.status(200).json({
      success: true,
      data: items.map((item) =>
        withOffer(withStockFields(decorateCheckLevel(item, levelsByCategory), fields), offers)
      ),
      // Which stock fields this user is shown, so the app can leave out what
      // it does not have rather than show it as 0
      fields,
      pagination: {
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
      }
    });

  } catch (error) {
    console.error('Get items (salesman) error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Get single item by ID (salesman access)
exports.getItemByIdForSalesman = async (req, res) => {
  try {
    let item = await Item.findById(req.params.id).select('name price quantity category').lean();

    const scope = ownCategoryScope(req.user);
    if (item && scope) {
      const allowed = await allowedCategoryNames(scope);
      if (allowed && !allowed.includes(item.category || '')) item = null;
    }

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Item not found'
      });
    }

    const fields = await visibleStockFields(req.user);
    res.status(200).json({
      success: true,
      data: withOffer(withStockFields(item, fields), await offerTagsFor(req.user)),
      fields
    });

  } catch (error) {
    console.error('Get item by ID (salesman) error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Get purchase/sales statistics for a single item (Admin)
exports.getItemStats = async (req, res) => {
  try {
    const itemId = new mongoose.Types.ObjectId(req.params.id);

    const item = await Item.findById(itemId);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Item not found'
      });
    }

    // One row per order containing this item
    const rows = await Order.aggregate([
      { $match: { 'items.item': itemId } },
      { $unwind: '$items' },
      { $match: { 'items.item': itemId } },
      // The party is a customer on sell/return orders, a vendor on purchases
      { $lookup: { from: 'customers', localField: 'customerName', foreignField: '_id', as: 'customer' } },
      { $lookup: { from: 'vendors', localField: 'customerName', foreignField: '_id', as: 'vendor' } },
      {
        $project: {
          type: 1,
          status: 1,
          createdAt: 1,
          quantity: '$items.quantity',
          partyName: {
            $arrayElemAt: [{ $cond: [{ $eq: ['$customerModel', 'Vendor'] }, '$vendor.name', '$customer.name'] }, 0]
          }
        }
      },
      { $sort: { createdAt: -1 } }
    ]);

    const purchases = rows.filter((r) => r.type === 'purchase order');
    const completedPurchases = purchases.filter((r) => r.status === 'completed');
    const sales = rows.filter(
      (r) => r.type === 'sell order' && !['cancelled', 'cancellation_requested'].includes(r.status)
    );

    const sum = (arr) => arr.reduce((acc, r) => acc + (r.quantity || 0), 0);

    res.status(200).json({
      success: true,
      data: {
        totalPurchased: sum(completedPurchases),
        pendingPurchase: sum(purchases.filter((r) => r.status === 'pending')),
        purchaseOrders: purchases.length,
        totalSold: sum(sales),
        sellOrders: sales.length,
        lastPurchase: purchases[0]
          ? { date: purchases[0].createdAt, quantity: purchases[0].quantity, status: purchases[0].status }
          : null,
        lastSold: sales[0]
          ? { date: sales[0].createdAt, quantity: sales[0].quantity, status: sales[0].status }
          : null,
        recentActivity: rows.slice(0, 6).map((r) => ({
          orderId: r._id,
          type: r.type,
          partyName: r.partyName,
          status: r.status,
          quantity: r.quantity,
          date: r.createdAt
        }))
      }
    });
  } catch (error) {
    console.error('Get item stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Bulk increase price for all items in a category
exports.bulkUpdatePriceByCategory = async (req, res) => {
  try {
    const { category, amount } = req.body;

    if (!category || typeof category !== 'string' || !category.trim()) {
      return res.status(400).json({ success: false, message: 'category is required' });
    }
    const increase = parseFloat(amount);
    if (isNaN(increase) || increase === 0) {
      return res.status(400).json({ success: false, message: 'amount must be a non-zero number' });
    }

    const result = await Item.updateMany(
      { category: category.trim() },
      { $inc: { price: increase } }
    );

    getIO().emit('items_updated');

    res.status(200).json({
      success: true,
      message: `Price updated for ${result.modifiedCount} item(s) in category "${category}"`,
      modifiedCount: result.modifiedCount
    });
  } catch (error) {
    console.error('Bulk price update error:', error);
    res.status(500).json({ success: false, message: error.message || 'Internal server error' });
  }
};

// Bulk import items from Excel — rows with an ID update the matching item,
// rows without one create a new item
exports.bulkImportItems = async (req, res) => {
  try {
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'items array is required' });
    }

    let created = 0;
    let updated = 0;
    const errors = [];
    // Rows of one file can also clash with each other, not just with the database
    const seen = new Set();

    // Records the name/category a row is taking, or reports why it cannot
    const claimName = async (name, category, rowLabel, excludeId = null) => {
      const key = itemDuplicateKey(name, category);
      if (seen.has(key)) {
        errors.push(`${rowLabel}: duplicate of an earlier row in this file`);
        return false;
      }
      const clash = await findDuplicate(Item, itemDuplicateQuery(name, category), excludeId);
      if (clash) {
        errors.push(`${rowLabel}: ${itemDuplicateMessage(name, category)}`);
        return false;
      }
      seen.add(key);
      return true;
    };

    for (let i = 0; i < items.length; i++) {
      const row = items[i] || {};
      const rowLabel = row.name ? row.name : `Row ${i + 1}`;
      const price = row.price !== undefined && row.price !== '' ? parseFloat(row.price) : undefined;
      const quantity = row.quantity !== undefined && row.quantity !== '' ? parseInt(row.quantity, 10) : undefined;
      const checkLevel = parseCheckLevel(row.checkLevel);

      try {
        if (row._id) {
          const current = await Item.findById(row._id);
          if (!current) {
            errors.push(`${rowLabel}: no item found for ID ${row._id}`);
            continue;
          }

          const updateData = {};
          if (row.name !== undefined && String(row.name).trim() !== '') updateData.name = String(row.name).trim();
          if (price !== undefined && !isNaN(price)) updateData.price = price;
          if (quantity !== undefined && !isNaN(quantity)) updateData.quantity = quantity;
          if (row.category !== undefined) updateData.category = String(row.category).trim();
          if (checkLevel !== undefined) updateData.checkLevel = checkLevel;

          const nextName = updateData.name !== undefined ? updateData.name : current.name;
          const nextCategory =
            updateData.category !== undefined ? updateData.category : current.category;

          // Rows that keep their name and category are just price/stock edits
          if (
            !itemIdentityUnchanged(nextName, nextCategory, current) &&
            !(await claimName(nextName, nextCategory, rowLabel, current._id))
          ) continue;

          await Item.findByIdAndUpdate(row._id, updateData, { new: true, runValidators: true });
          updated++;
        } else {
          if (!row.name || !String(row.name).trim()) {
            errors.push(`${rowLabel}: name is required`);
            continue;
          }

          const name = String(row.name).trim();
          const category = row.category ? String(row.category).trim() : '';

          if (!(await claimName(name, category, rowLabel))) continue;

          const item = new Item({
            name,
            price,
            quantity,
            category,
            checkLevel: checkLevel ?? null
          });
          await item.save();
          created++;
        }
      } catch (rowError) {
        errors.push(`${rowLabel}: ${rowError.message}`);
      }
    }

    if (created + updated > 0) getIO().emit('items_updated');

    res.status(200).json({
      success: true,
      message: `Import complete: ${created} created, ${updated} updated${errors.length ? `, ${errors.length} failed` : ''}`,
      created,
      updated,
      errors
    });

  } catch (error) {
    console.error('Bulk import items error:', error);
    res.status(500).json({ success: false, message: error.message || 'Internal server error' });
  }
};

// Delete item
exports.deleteItem = async (req, res) => {
  try {
    const item = await Item.findByIdAndDelete(req.params.id);

    if (!item) {
      return res.status(404).json({ 
        success: false, 
        message: 'Item not found' 
      });
    }

    getIO().emit('items_updated');

    res.status(200).json({
      success: true,
      message: 'Item deleted successfully'
    });

  } catch (error) {
    console.error('Delete item error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
};

