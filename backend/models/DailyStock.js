const mongoose = require('mongoose');

// Every item's stock at the close of a day — like Tally's stock on a date, so
// the admin can pick a day, see what was on hand then, and set it against
// another day to find where a figure went wrong (a mistake in an order, a
// bill, a delivery, a return or a stock edit).
//
// The server overwrites today's document every half hour and once more just
// before midnight (Indian time), so when the day ends the last one taken
// stays as that day's closing stock (see utils/closingStock.js). One document
// per day; an item's name and category are copied in so a later rename or a
// deleted item still reads right.
const dailyStockSchema = new mongoose.Schema(
  {
    // "YYYY-MM-DD", in Indian time
    date: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    takenAt: { type: Date, required: true },
    items: [
      {
        _id: false,
        item: { type: mongoose.Schema.Types.ObjectId, ref: 'Item', required: true },
        name: { type: String, default: '' },
        category: { type: String, default: '' },
        quantity: { type: Number, default: 0 }
      }
    ]
  },
  { timestamps: true }
);

module.exports = mongoose.model('DailyStock', dailyStockSchema);
