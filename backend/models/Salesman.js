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
  // Shade cards the admin has handed this salesman, and how many of them are
  // on orders that are not cancelled. A new shade card order fits only while
  // shadeCardsUsed + its cards <= shadeCardQuota (see shadeCardController).
  shadeCardQuota: {
    type: Number,
    default: 0,
    min: [0, 'Shade card allocation cannot be negative']
  },
  shadeCardsUsed: {
    type: Number,
    default: 0,
    min: 0
  },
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

