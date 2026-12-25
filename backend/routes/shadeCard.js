const express = require('express');
const router = express.Router();
const controller = require('../controllers/shadeCardController');
const authMiddleware = require('../middleware/auth');
const { roleAuth } = require('../middleware/roleAuth');

// Staff who handle shade card orders after they are placed
const staffAuth = roleAuth('admin', 'roller', 'accounts');
// Everyone who reads shade card orders — the controller pins salesmen to their
// own orders and shops (customers signed into the app) to their own requests
const readAuth = roleAuth('admin', 'roller', 'accounts', 'salesman', 'customer');
// The lists the branch manager's folder report reads as well
const listAuth = roleAuth('admin', 'roller', 'accounts', 'salesman', 'customer', 'branch_manager');
const salesmanAuth = roleAuth('salesman');

// The shade card list — salesmen, shops and staff see the active cards, the admin all
router.get('/cards', listAuth, controller.listShadeCards);
router.post('/cards', authMiddleware, controller.createShadeCard);
router.put('/cards/:id', authMiddleware, controller.updateShadeCard);
router.delete('/cards/:id', authMiddleware, controller.deleteShadeCard);

// How many shade cards each salesman has been given
router.get('/allocations', authMiddleware, controller.listAllocations);
router.put('/allocations/:salesmanId', authMiddleware, controller.setAllocation);
router.get('/my-allocation', salesmanAuth, controller.myAllocation);

// Stock: shade cards that came in, and what is in hand / free per card
router.get('/stock', authMiddleware, controller.getStock);
router.get('/receipts', authMiddleware, controller.listReceipts);
router.post('/receipts', authMiddleware, controller.createReceipt);
router.delete('/receipts/:id', authMiddleware, controller.deleteReceipt);

// Customer types offered on the order form
router.get('/recipient-types', roleAuth('admin', 'roller', 'accounts', 'salesman', 'branch_manager'), controller.listRecipientTypes);

// Orders
router.get('/orders/summary', roleAuth('admin', 'accounts'), controller.getSummary);
router.get('/orders', listAuth, controller.listOrders);
router.get('/orders/:id', readAuth, controller.getOrder);
// Salesmen order for themselves; the admin for a salesman or the office; a
// shop sends a request that waits for the admin's approval
router.post('/orders', roleAuth('admin', 'salesman', 'customer'), controller.createOrder);
router.post('/orders/:id/approve', authMiddleware, controller.approveOrder);
router.put('/orders/:id/status', staffAuth, controller.updateStatus);
router.put('/orders/:id/payment', roleAuth('admin', 'accounts'), controller.updatePayment);
router.put('/orders/:id/cancel', roleAuth('admin', 'salesman', 'customer'), controller.cancelOrder);
// Admin: put right an order's details
router.put('/orders/:id', authMiddleware, controller.updateOrder);
router.delete('/orders/:id', authMiddleware, controller.deleteOrder);

module.exports = router;
