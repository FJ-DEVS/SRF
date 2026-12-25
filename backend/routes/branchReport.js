const express = require('express');
const router = express.Router();
const { roleAuth } = require('../middleware/roleAuth');
const controller = require('../controllers/branchReportController');

// Salesman-wise consolidation, which investors read too
router.get('/movement', roleAuth('admin', 'investor', 'branch_manager'), controller.getMovement);

// Shade card and new counter reports on the branch manager dashboard
router.use(roleAuth('admin', 'branch_manager'));
router.get('/folders', controller.getFolders);
router.get('/new-counters', controller.getNewCounters);
router.get('/customer-folders/:id', controller.getCustomerFolders);

module.exports = router;
