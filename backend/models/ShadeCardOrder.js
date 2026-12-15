const mongoose = require('mongoose');

// Steps a shade card order moves through, as a sell order does: a new order
// waits on the accounts manager (pending), who sends it to the rollers to pack
// (to_pack); the rollers pack it (packed); the accounts manager marks it
// dispatched and delivered. "cancelled" is final and gives the cards back to
// the salesman's allocation.
// A shop asking from the app starts one step earlier, at "requested": it has
// taken no cards from anyone yet. When the admin approves it, the cards come
// out of the shop's salesman's allocation (or the free stock, as an office
// order) and it moves on to "pending".
const SHADE_CARD_STATUSES = ['requested', 'pending', 'to_pack', 'packed', 'dispatched', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['not_paid', 'paid'];

// Who the cards are for. A "Shop" is picked from our customer list; every
// other type is typed in, and types typed in before are offered again.
const SHOP = 'Shop';
const DEFAULT_RECIPIENT_TYPES = [SHOP, 'Contractor', 'Interior Designer', 'Architect', 'Customer'];
// Types from the first version, now folded into "Shop". Older app builds may
// still send them; server.js renames them on stored orders.
const LEGACY_SHOP_TYPES = ['End Customer', 'Dealer'];

// One shade card on the order. The name is copied in so the order still reads
// right after the card is renamed or deleted.
const lineSchema = new mongoose.Schema({
  shadeCard: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ShadeCard',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  quantity: {
    type: Number,
    required: true,
    min: [1, 'Quantity must be at least 1']
  }
}, { _id: false });

const historySchema = new mongoose.Schema({
  status: { type: String, enum: SHADE_CARD_STATUSES, required: true },
  at: { type: Date, default: Date.now },
  byRole: { type: String, default: '' },
  byName: { type: String, default: '' }
}, { _id: false });

const shadeCardOrderSchema = new mongoose.Schema({
  // SC-0001, SC-0002 … — easy to read out on the phone
  orderNumber: {
    type: String,
    required: true,
    unique: true
  },
  // Null on an order the admin placed for the office — it used no salesman's
  // allocation, and salesmanName reads "Office"
  salesman: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Salesman',
    default: null,
    index: true
  },
  salesmanName: {
    type: String,
    trim: true,
    default: ''
  },
  recipientType: {
    type: String,
    required: [true, 'Customer type is required'],
    trim: true,
    maxlength: [60, 'Customer type is too long']
  },
  // Set when recipientType is "Shop" — the customer picked from the list
  customer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer',
    default: null
  },
  recipientName: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
    maxlength: [120, 'Name is too long']
  },
  town: {
    type: String,
    required: [true, 'Town / locality is required'],
    trim: true,
    maxlength: [120, 'Town / locality is too long']
  },
  mobile: {
    type: String,
    required: [true, 'Mobile number is required'],
    trim: true,
    maxlength: [20, 'Mobile number is too long']
  },
  address: {
    type: String,
    required: [true, 'Address is required'],
    trim: true,
    maxlength: [500, 'Address is too long']
  },
  pincode: {
    type: String,
    trim: true,
    default: '',
    maxlength: [12, 'PIN code is too long']
  },
  productNumber: {
    type: String,
    trim: true,
    default: '',
    maxlength: [120, 'Product number is too long']
  },
  items: {
    type: [lineSchema],
    validate: {
      validator: (items) => Array.isArray(items) && items.length > 0,
      message: 'Pick at least one shade card'
    }
  },
  totalQuantity: {
    type: Number,
    required: true,
    min: 1
  },
  cargo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Cargo',
    default: null
  },
  cargoName: {
    type: String,
    trim: true,
    default: ''
  },
  notes: {
    type: String,
    trim: true,
    default: '',
    maxlength: [500, 'Notes are too long']
  },
  // How many boxes the rollers packed it into — asked when they mark it
  // packed, and printed on the dispatch declaration
  boxes: {
    type: Number,
    default: null,
    min: [1, 'At least one box']
  },
  status: {
    type: String,
    enum: SHADE_CARD_STATUSES,
    default: 'pending',
    index: true
  },
  statusHistory: {
    type: [historySchema],
    default: []
  },
  paymentStatus: {
    type: String,
    enum: PAYMENT_STATUSES,
    default: 'not_paid'
  }
}, {
  timestamps: true
});

shadeCardOrderSchema.index({ createdAt: -1 });

// Running number behind orderNumber
const counterSchema = new mongoose.Schema({
  _id: String,
  seq: { type: Number, default: 0 }
});
const ShadeCardCounter = mongoose.models.ShadeCardCounter
  || mongoose.model('ShadeCardCounter', counterSchema);

const nextOrderNumber = async () => {
  const counter = await ShadeCardCounter.findOneAndUpdate(
    { _id: 'shadeCardOrder' },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `SC-${String(counter.seq).padStart(4, '0')}`;
};

module.exports = mongoose.model('ShadeCardOrder', shadeCardOrderSchema);
module.exports.SHADE_CARD_STATUSES = SHADE_CARD_STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
module.exports.DEFAULT_RECIPIENT_TYPES = DEFAULT_RECIPIENT_TYPES;
module.exports.SHOP = SHOP;
module.exports.LEGACY_SHOP_TYPES = LEGACY_SHOP_TYPES;
module.exports.nextOrderNumber = nextOrderNumber;
