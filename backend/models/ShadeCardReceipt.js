const mongoose = require('mongoose');

// Shade cards coming in — a load from the supplier, entered by the admin as a
// purchase order is for items. What has come in, less what is on orders, is
// the shade card stock; allocations to salesmen come out of it.
const lineSchema = new mongoose.Schema({
  shadeCard: { type: mongoose.Schema.Types.ObjectId, ref: 'ShadeCard', required: true },
  // Kept so the entry still reads right after the card is renamed or deleted
  name: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true, min: [1, 'Quantity must be at least 1'] }
}, { _id: false });

const shadeCardReceiptSchema = new mongoose.Schema({
  // IN-0001, IN-0002 …
  receiptNumber: { type: String, required: true, unique: true },
  date: { type: Date, required: true, default: Date.now },
  supplier: { type: String, trim: true, default: '', maxlength: [120, 'Supplier is too long'] },
  notes: { type: String, trim: true, default: '', maxlength: [500, 'Notes are too long'] },
  items: {
    type: [lineSchema],
    validate: {
      validator: (items) => Array.isArray(items) && items.length > 0,
      message: 'Add at least one shade card'
    }
  },
  totalQuantity: { type: Number, required: true, min: 1 },
  createdBy: { type: String, trim: true, default: '' }
}, {
  timestamps: true
});

shadeCardReceiptSchema.index({ date: -1 });

const counterSchema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } });
const ShadeCardCounter = mongoose.models.ShadeCardCounter
  || mongoose.model('ShadeCardCounter', counterSchema);

const nextReceiptNumber = async () => {
  const counter = await ShadeCardCounter.findOneAndUpdate(
    { _id: 'shadeCardReceipt' },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `IN-${String(counter.seq).padStart(4, '0')}`;
};

module.exports = mongoose.model('ShadeCardReceipt', shadeCardReceiptSchema);
module.exports.nextReceiptNumber = nextReceiptNumber;
