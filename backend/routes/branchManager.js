const express = require('express');
const router = express.Router();
const controller = require('../controllers/branchManagerController');
const authMiddleware = require('../middleware/auth');
const { roleAuth } = require('../middleware/roleAuth');

// Public route - branch manager login
router.post('/login', controller.loginBranchManager);

// Branch manager's own session check — 401s the moment the account is deleted
router.get('/verify', roleAuth('branch_manager'), controller.verifyBranchManager);

// Admin only routes - branch manager account management
router.post('/', authMiddleware, controller.createBranchManager);
router.get('/', authMiddleware, controller.getAllBranchManagers);
router.get('/:id', authMiddleware, controller.getBranchManager);
router.put('/:id', authMiddleware, controller.updateBranchManager);
router.delete('/:id', authMiddleware, controller.deleteBranchManager);

module.exports = router;
