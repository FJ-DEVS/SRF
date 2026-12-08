const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const salesmanSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true
  },
  username: {
    type: String,
    required: [true, 'Username is required'],
    unique: true,
    trim: true,
    lowercase: true
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: [6, 'Password must be at least 6 characters']
  },
  phone: {
    type: String,
    required: [true, 'Phone number is required'],
    trim: true
  },
  plainPassword: {
    type: String,
    default: ''
  },
  // Customers this salesman may serve, item categories they may sell and
  // cargos they may send orders by. Unset means every one — see
  // utils/permissions.js.
  allowedCustomers: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Customer' }],
    default: undefined
  },
  allowedCategories: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
    default: undefined
  },
  allowedCargos: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Cargo' }],
    default: undefined
  },
  // Shade cards the admin has handed this salesman, card by card (0.8mm: 5,
  // 1mm: 5 …), and how many of each are on orders that are not cancelled. An
  // order fits only while every card on it stays within its own quota (see
  // shadeCardController). A card with no entry has a quota of 0.
  shadeCardAllocations: {
    type: [{
      _id: false,
      shadeCard: { type: mongoose.Schema.Types.ObjectId, ref: 'ShadeCard', required: true },
      quota: { type: Number, default: 0, min: [0, 'Shade card allocation cannot be negative'] },
      used: { type: Number, default: 0, min: 0 }
    }],
    default: []
  },
  // LEGACY — one total for every card, from before allocations were per card.
  // server.js moves these into shadeCardAllocations on start and unsets them.
  shadeCardQuota: { type: Number, default: undefined },
  shadeCardsUsed: { type: Number, default: undefined },
  createdAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Hash password before saving
salesmanSchema.pre('save', async function() {
  if (!this.isModified('password')) {
    return;
  }
  
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Method to compare passwords
salesmanSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('Salesman', salesmanSchema);

