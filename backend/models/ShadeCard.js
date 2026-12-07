const mongoose = require('mongoose');

// A kind of shade card (sample folder) the company hands out — 0.8mm, 1mm,
// Acrylic and so on. The admin keeps this list; salesmen pick from the active
// ones when they request shade cards for a customer, dealer or designer.
const shadeCardSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Shade card name is required'],
    trim: true,
    maxlength: [80, 'Name is too long']
  },
  description: {
    type: String,
    trim: true,
    default: '',
    maxlength: [300, 'Description is too long']
  },
  // Inactive cards stay on past orders but can no longer be requested
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('ShadeCard', shadeCardSchema);
