const express = require('express');
const router = express.Router();
const { roleAuth } = require('../middleware/roleAuth');
const controller = require('../controllers/closingStockController');
const daily = require('../controllers/dailyStockController');

// Every item's stock as each day closed, and the orders behind a change —
// the admin's check for mistakes in orders, bills, deliveries and returns
router.get('/daily', roleAuth('admin'), daily.getDailyStock);
router.get('/daily/movements', roleAuth('admin'), daily.getItemMovements);

// Closing stock per category per month — the stock side of the investor
// dashboard's sale : stock ratio graph. Investors read it; only the admin
// types figures in or sets the target ratio.
router.get('/', roleAuth('admin', 'investor'), controller.getClosingStock);
router.put('/', roleAuth('admin'), controller.setClosingStock);
router.put('/target', roleAuth('admin'), controller.setRatioTarget);

module.exports = router;
