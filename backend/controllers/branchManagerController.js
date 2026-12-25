const BranchManager = require('../models/BranchManager');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { exact, findDuplicate } = require('../utils/duplicateCheck');
const { revokeSession } = require('../socket');
const { applySort } = require('../utils/listSort');

// Branch manager login
exports.loginBranchManager = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }

    const manager = await BranchManager.findOne({ username: String(username).toLowerCase().trim() });
    if (!manager) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const isPasswordValid = await manager.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const token = jwt.sign(
      {
        id: manager._id,
        username: manager.username,
        role: 'branch_manager',
        name: manager.name || manager.username
      },
      process.env.JWT_SECRET,
      // Same 30-day window as rollers: deleting the account still kills every
      // open session on its next request (middleware/roleAuth.js).
      { expiresIn: '30d' }
    );

    res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      user: {
        id: manager._id,
        username: manager.username,
        name: manager.name || manager.username,
        phone: manager.phone,
        role: 'branch_manager'
      }
    });

  } catch (error) {
    console.error('Branch manager login error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Verify the caller's own session — lets an idle branch manager dashboard notice that the
// admin deleted the account
exports.verifyBranchManager = (req, res) => {
  res.status(200).json({ success: true, user: req.user });
};

// Create branch manager (Admin only)
exports.createBranchManager = async (req, res) => {
  try {
    const { name, username, password, phone } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }

    const existing = await findDuplicate(BranchManager, { username: exact(username) });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Username already exists'
      });
    }

    const manager = new BranchManager({
      name,
      username,
      password,
      plainPassword: password,
      phone
    });

    await manager.save();

    const managerResponse = manager.toObject();
    delete managerResponse.password;

    res.status(201).json({
      success: true,
      message: 'Branch manager created successfully',
      data: managerResponse
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'Username already exists' });
    }
    console.error('Create branch manager error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Internal server error'
    });
  }
};

// Get all branch managers (Admin only)
exports.getAllBranchManagers = async (req, res) => {
  try {
    const { search, sort, page = 1, limit = 10 } = req.query;

    let query = {};

    if (search) {
      query = {
        $or: [
          { name: { $regex: search, $options: 'i' } },
          { username: { $regex: search, $options: 'i' } },
          { phone: { $regex: search, $options: 'i' } }
        ]
      };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const managers = await applySort(
      BranchManager.find(query).select('-password'),
      sort
    )
      .skip(skip)
      .limit(parseInt(limit));

    const total = await BranchManager.countDocuments(query);

    res.status(200).json({
      success: true,
      data: managers,
      pagination: {
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
      }
    });

  } catch (error) {
    console.error('Get branch managers error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Get single branch manager (Admin only)
exports.getBranchManager = async (req, res) => {
  try {
    const manager = await BranchManager.findById(req.params.id).select('-password');

    if (!manager) {
      return res.status(404).json({
        success: false,
        message: 'Branch manager not found'
      });
    }

    res.status(200).json({
      success: true,
      data: manager
    });

  } catch (error) {
    console.error('Get branch manager error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

// Update branch manager (Admin only)
exports.updateBranchManager = async (req, res) => {
  try {
    const { name, username, password, phone } = req.body;

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (username) updateData.username = username;
    if (phone !== undefined) updateData.phone = phone;

    if (username) {
      const existing = await findDuplicate(
        BranchManager,
        { username: exact(username) },
        req.params.id
      );
      if (existing) {
        return res.status(400).json({ success: false, message: 'Username already exists' });
      }
    }
    if (password) {
      const salt = await bcrypt.genSalt(10);
      updateData.password = await bcrypt.hash(password, salt);
      updateData.plainPassword = password;
    }

    const manager = await BranchManager.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    ).select('-password');

    if (!manager) {
      return res.status(404).json({
        success: false,
        message: 'Branch manager not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Branch manager updated successfully',
      data: manager
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'Username already exists' });
    }
    console.error('Update branch manager error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Internal server error'
    });
  }
};

// Delete branch manager (Admin only)
exports.deleteBranchManager = async (req, res) => {
  try {
    const manager = await BranchManager.findByIdAndDelete(req.params.id);

    if (!manager) {
      return res.status(404).json({
        success: false,
        message: 'Branch manager not found'
      });
    }

    // Their token is already dead server-side (middleware/roleAuth.js); this
    // makes an open branch manager dashboard log itself out instantly.
    revokeSession('branch_manager', manager._id);

    res.status(200).json({
      success: true,
      message: 'Branch manager deleted successfully'
    });

  } catch (error) {
    console.error('Delete branch manager error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};
