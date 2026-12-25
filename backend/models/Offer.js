const mongoose = require('mongoose');

// A clearance offer ("Mega Discount Sale"): for a set period, every sheet of
// the listed items bought gets a flat rupee discount — ₹50 a sheet on one
// line, ₹100 on another. Made from stock that has not sold for months, so it
// moves. Shown to customers in the app (the items, and what they saved) and
// to salesmen (what their customers saved).
//
// The discount a customer gets is worked out from their sell orders in the
// period, the same way scheme points are — see utils/offerSavings.js.

const offerItemSchema = new mongoose.Schema({
  item: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Item',
    required: [true, 'Item is required']
  },
  // Kept as they were when the item was added, for an item since deleted
  itemName: { type: String, trim: true, default: '' },
  category: { type: String, trim: true, default: '' },
  // Rupees off each sheet
  discount: {
    type: Number,
    required: [true, 'Discount is required'],
    min: [0, 'Discount cannot be negative']
  },
  // Sheets the offer covers: the stock there was when the item was put on
  // offer. Orders use it up oldest first; once it is gone the item is off the
  // offer, even if new stock comes in. Null (offers that ended before this
  // was kept): no limit.
  stock: {
    type: Number,
    default: null,
    min: [0, 'Offer stock cannot be negative']
  }
}, { _id: false });

const offerSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Offer name is required'],
    trim: true
  },
  // A line or two for customers: "On every sheet till stock lasts"
  note: {
    type: String,
    trim: true,
    default: '',
    maxlength: [300, 'Note cannot be longer than 300 characters']
  },
  // Start of the first day and end of the last day, India time
  fromDate: {
    type: Date,
    required: [true, 'From date is required']
  },
  toDate: {
    type: Date,
    required: [true, 'To date is required']
  },
  items: [offerItemSchema]
}, {
  timestamps: true
});

offerSchema.index({ fromDate: 1, toDate: 1 });

module.exports = mongoose.model('Offer', offerSchema);
