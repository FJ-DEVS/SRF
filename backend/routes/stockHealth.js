const express = require('express');
const router = express.Router();
const { roleAuth } = require('../middleware/roleAuth');
const controller = require('../controllers/stockHealthController');

// Stock that isn't moving — the admin trims reorder levels from it, the
// investor and the branch manager read it
router.get('/non-moving', roleAuth('admin', 'investor', 'branch_manager'), controller.getNonMoving);

module.exports = router;
