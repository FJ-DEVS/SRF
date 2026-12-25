const express = require('express');
const http = require('http');
const app = express();
const mongoose = require('mongoose');
const cors = require('cors');
const socket = require('./socket');

require('dotenv').config();

app.use(cors());

const server = http.createServer(app);
socket.init(server);

mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch((err) => console.error('MongoDB connection error:', err));



// Mounted ahead of the JSON parser below: the Tally API parses its own, larger bodies
app.use('/api/v1/tally', require('./routes/tallyApi'));
// An imported Tally XML export arrives as one list of every pending bill —
// hundreds of KB. Parsed here first; the default parser below skips a parsed body.
app.use('/api/tally/outstandings/import', express.json({ limit: '10mb' }));

app.use(express.json());

// Import routes
const adminAuthRoutes = require('./routes/adminAuth');
const salesmanRoutes = require('./routes/salesman');
const customerRoutes = require('./routes/customer');
const vendorRoutes = require('./routes/vendor');
const itemRoutes = require('./routes/item');
const damagedItemRoutes = require('./routes/damagedItem');
const cargoRoutes = require('./routes/cargo');
const orderRoutes = require('./routes/order');
const failedOrderRoutes = require('./routes/failedOrder');
const categoryRoutes = require('./routes/category');
const schemaRoutes = require('./routes/schema');
const rakRoutes = require('./routes/rak');
const rollerRoutes = require('./routes/roller');
const accountsManagerRoutes = require('./routes/accountsManager');
const crmManagerRoutes = require('./routes/crmManager');
const investorRoutes = require('./routes/investor');
const branchManagerRoutes = require('./routes/branchManager');
const branchReportRoutes = require('./routes/branchReport');
const placementRoutes = require('./routes/placement');
const uploadRoutes = require('./routes/upload');
const databaseRoutes = require('./routes/database');
const reorderRoutes = require('./routes/reorder');
const settingsRoutes = require('./routes/settings');
const tallyRoutes = require('./routes/tally');
const viewerRoutes = require('./routes/viewer');
const closingStockRoutes = require('./routes/closingStock');
const stockHealthRoutes = require('./routes/stockHealth');
const shadeCardRoutes = require('./routes/shadeCard');
const offerRoutes = require('./routes/offer');
const { startClosingStockSnapshots } = require('./utils/closingStock');
const Category = require('./models/Category');

// Use routes
app.use('/api/admin', adminAuthRoutes);
app.use('/api/salesman', salesmanRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/vendors', vendorRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/damaged-items', damagedItemRoutes);
app.use('/api/cargo', cargoRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/failed-orders', failedOrderRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/schemas', schemaRoutes);
app.use('/api/raks', rakRoutes);
app.use('/api/rollers', rollerRoutes);
app.use('/api/accounts', accountsManagerRoutes);
app.use('/api/crm', crmManagerRoutes);
app.use('/api/investors', investorRoutes);
app.use('/api/branch-managers', branchManagerRoutes);
app.use('/api/branch-reports', branchReportRoutes);
app.use('/api/placements', placementRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/database', databaseRoutes);
app.use('/api/reorder', reorderRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/tally', tallyRoutes);
app.use('/api/viewers', viewerRoutes);
app.use('/api/closing-stock', closingStockRoutes);
app.use('/api/stock-health', stockHealthRoutes);
app.use('/api/shade-cards', shadeCardRoutes);
app.use('/api/offers', offerRoutes);

async function seedCategories() {
  const defaults = ['0.8mm', '1mm', '3mm', '0.72mm'];
  for (const name of defaults) {
    await Category.findOneAndUpdate({ name }, { name }, { upsert: true, new: true });
  }
  console.log('Default categories seeded');
}

// Raks gained a `capacity` and placements gained a `quantity` after the first
// version shipped, where a rak simply held one item. Bring any rows created
// under the old rules up to the current shape.
async function migratePlacementCapacity() {
  const Rak = require('./models/Rak');
  const Placement = require('./models/Placement');

  // Drops the old unique-on-rak index that used to block a second item
  await Placement.syncIndexes();

  const raks = await Rak.updateMany(
    { capacity: { $exists: false } },
    { $set: { capacity: 1 } }
  );
  if (raks.modifiedCount) {
    console.warn(
      `Backfilled capacity=1 on ${raks.modifiedCount} rak(s) created before rak space existed — ` +
      'set their real space in Admin → Raks'
    );
  }

  const placements = await Placement.updateMany(
    { quantity: { $exists: false } },
    { $set: { quantity: 1 } }
  );
  if (placements.modifiedCount) {
    console.warn(`Backfilled quantity=1 on ${placements.modifiedCount} legacy placement(s)`);
  }
}

// Incentive points used to be allocated per item; they are now allocated per
// category. Rewrite any allocation still written the old way to the category
// its item belongs to — the highest rate wins when several items collapse into
// the same category.
async function migrateSchemaAllocations() {
  const Item = require('./models/Item');
  const schemas = mongoose.connection.collection('schemas');

  const legacy = await schemas.find({ 'pointsAllocations.item': { $exists: true } }).toArray();
  if (legacy.length === 0) return;

  const [items, categories] = await Promise.all([
    Item.find().select('category').lean(),
    Category.find().select('name').lean()
  ]);
  const categoryByItemId = new Map(items.map((i) => [String(i._id), i.category]));
  const categoryIdByName = new Map(categories.map((c) => [c.name, c._id]));

  let converted = 0;
  for (const schema of legacy) {
    const byCategoryId = new Map();
    for (const alloc of schema.pointsAllocations || []) {
      // Allocations already on the new shape are kept as they are
      const categoryId = alloc.category || categoryIdByName.get(categoryByItemId.get(String(alloc.item)));
      if (!categoryId) continue;
      const key = String(categoryId);
      const points = Number(alloc.points) || 0;
      if (!byCategoryId.has(key) || byCategoryId.get(key).points < points) {
        byCategoryId.set(key, {
          category: categoryId,
          categoryName: alloc.categoryName || categoryByItemId.get(String(alloc.item)) || '',
          points
        });
      }
    }

    await schemas.updateOne(
      { _id: schema._id },
      { $set: { pointsAllocations: [...byCategoryId.values()] } }
    );
    converted++;
  }

  console.warn(
    `Converted item-based incentive points to category-based on ${converted} schema(s). ` +
    'Items with no category were dropped — review them in Admin → Schema.'
  );
}

// A customer used to have one app login (username / password on the customer,
// with shopSalesmanName as "Order by"); now a shop has a list, appUsers. Move
// each old login into the list under the customer's own _id, so the tokens
// already out there — which carry only the customer id — stay signed in and
// can still be revoked one login at a time (see middleware/roleAuth.js).
async function migrateCustomerAppLogins() {
  const customers = mongoose.connection.collection('customers');
  const legacy = await customers
    .find({ username: { $exists: true, $nin: [null, ''] } })
    .toArray();
  if (legacy.length === 0) return;

  let moved = 0;
  for (const customer of legacy) {
    const login = {
      _id: customer._id,
      name: customer.shopSalesmanName || '',
      username: String(customer.username).trim().toLowerCase()
    };
    if (customer.password) login.password = customer.password;
    if (customer.plainPassword) login.plainPassword = customer.plainPassword;

    const result = await customers.updateOne(
      { _id: customer._id, username: customer.username },
      { $push: { appUsers: login }, $unset: { username: 1, password: 1, plainPassword: 1 } }
    );
    moved += result.modifiedCount;
  }
  console.warn(`Moved ${moved} customer app login(s) into the new multi-login list`);

  // Make sure the unique index on appUsers.username is in place (create only —
  // never drops anything)
  await require('./models/Customer').createIndexes();
}

// Shade cards first shipped with "End Customer" (picked from the customer
// list) and "Dealer" as customer types; both are now "Shop". And a salesman's
// allocation was one total for every card; it is now per card. A total can't
// be split between cards, so each card a salesman already has on live orders
// gets an allocation equal to what is on them (nothing left to order) — the
// admin sets the real per-card numbers in Admin → Shade Cards.
async function migrateShadeCards() {
  const ShadeCardOrder = require('./models/ShadeCardOrder');
  const renamed = await ShadeCardOrder.updateMany(
    { recipientType: { $in: ShadeCardOrder.LEGACY_SHOP_TYPES } },
    { $set: { recipientType: ShadeCardOrder.SHOP } }
  );
  if (renamed.modifiedCount) {
    console.warn(`Renamed ${renamed.modifiedCount} shade card order(s) from End Customer / Dealer to Shop`);
  }

  const salesmen = mongoose.connection.collection('salesmen');
  const legacy = await salesmen
    .find({ $or: [{ shadeCardQuota: { $exists: true } }, { shadeCardsUsed: { $exists: true } }] })
    .toArray();
  for (const s of legacy) {
    const used = await ShadeCardOrder.aggregate([
      { $match: { salesman: s._id, status: { $ne: 'cancelled' } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.shadeCard', used: { $sum: '$items.quantity' } } }
    ]);
    const allocations = used.map((u) => ({ shadeCard: u._id, quota: u.used, used: u.used }));
    await salesmen.updateOne(
      { _id: s._id },
      { $set: { shadeCardAllocations: allocations }, $unset: { shadeCardQuota: 1, shadeCardsUsed: 1 } }
    );
    if (s.shadeCardQuota) {
      console.warn(
        `Shade cards: ${s.name} had ${s.shadeCardQuota} card(s) allocated in total — ` +
        'set them per card in Admin → Shade Cards → Salesman allocation'
      );
    }
  }
}

mongoose.connection.once('open', () => {
  migrateShadeCards().catch(console.error);
  seedCategories().catch(console.error);
  migratePlacementCapacity().catch(console.error);
  migrateSchemaAllocations().catch(console.error);
  migrateCustomerAppLogins().catch(console.error);
  require('./utils/offerSavings').migrateOfferStock().catch(console.error);
  // Each category's stock on hand, written against the month every half
  // hour — what the month closes with stays as its closing stock
  startClosingStockSnapshots();
});

const port = process.env.PORT;

server.listen(port, () => {
    console.log(`Server is running on  http://localhost:${port}`);
    console.log('Socket.IO listening for connections');
});