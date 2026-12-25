const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const categorySalesController = require('../controllers/categorySalesController');
const authMiddleware = require('../middleware/auth');
const { roleAuth } = require('../middleware/roleAuth');

// Placing an order and asking to cancel one: admin, salesmen and customers
// signed into the app (deleted accounts are rejected by roleAuth). The
// controller pins salesmen to sell orders and customers to their own.
const placeAuthMiddleware = roleAuth('admin', 'salesman', 'customer');

// The mobile app's list/detail: salesmen and customers
const appAuthMiddleware = roleAuth('salesman', 'customer');

// Reading orders is also open to accounts managers, who see every order but
// never create, edit or delete one
const readAuthMiddleware = roleAuth('admin', 'salesman', 'accounts');

// Status changes are also open to rollers, accounts managers and CRM managers —
// the controller pins rollers to "to roll" → "rolled", accounts managers to
// "pending" → "to roll" and "rolled" → "billed" on sell orders, and
// "pending" → "completed" on purchase orders, and CRM managers to
// "billed" → "delivered" on sell orders
const statusAuthMiddleware = roleAuth('admin', 'salesman', 'roller', 'accounts', 'crm');

// Approving a cancellation is shared with accounts managers; rejecting one
// stays with the admin
const cancelApproveAuthMiddleware = roleAuth('admin', 'accounts');

const rollerAuthMiddleware = roleAuth('roller');
const crmAuthMiddleware = roleAuth('crm');

// Reports investors may read too — they see these and change nothing
const reportAuthMiddleware = roleAuth('admin', 'investor');
// The sales reports among them, which branch managers read as well
const salesReportAuthMiddleware = roleAuth('admin', 'investor', 'branch_manager');

// Dashboard stats - Admin, accounts manager and investor
router.get('/stats', roleAuth('admin', 'accounts', 'investor'), orderController.getDashboardStats);

// Billed sales by category, salesman or customer — the investor dashboard's charts
router.get('/stats/sales-breakdown', salesReportAuthMiddleware, categorySalesController.getSalesBreakdown);
router.get('/stats/customer-categories', salesReportAuthMiddleware, categorySalesController.getCustomerCategories);
// Today / this week / this month per category, over the top of those charts
router.get('/stats/sales-snapshot', salesReportAuthMiddleware, categorySalesController.getSalesSnapshot);
// Each category's and each salesman's sales target for a month, and how much is reached
router.get('/stats/sales-targets', salesReportAuthMiddleware, categorySalesController.getSalesTargets);

// Consolidation report - Admin and investor
router.get('/consolidation', reportAuthMiddleware, orderController.getConsolidationReport);
router.get('/consolidation/salesmen', reportAuthMiddleware, orderController.getSalesmanMonthlySales);

// The mobile app's customer graphs: what each of a salesman's assigned
// customers buys, category by category (before /salesman/:id)
router.get('/salesman/customer-categories', roleAuth('salesman'), categorySalesController.getCustomerCategories);
// The signed-in salesman's own sales targets for a month, per category (before /salesman/:id)
router.get('/salesman/sales-targets', roleAuth('salesman'), categorySalesController.getSalesTargets);
// ...and what they sold today, this week and this month, per category (before /salesman/:id)
router.get('/salesman/sales-snapshot', roleAuth('salesman'), categorySalesController.getSalesSnapshot);

// App list/detail (same controller rules as GET / and GET /:id for role
// salesman; customers see only the orders they placed themselves)
router.get('/salesman/list', appAuthMiddleware, orderController.getAllOrders);
router.get('/salesman/:id', appAuthMiddleware, orderController.getOrder);

// Roller-only list/detail — the controller pins these to sell orders queued for rolling
router.get('/roller/list', rollerAuthMiddleware, orderController.getAllOrders);
router.get('/roller/customers', rollerAuthMiddleware, orderController.getRollerCustomers);
router.put('/roller/customers/:customerId/seen', rollerAuthMiddleware, orderController.markRollerCustomerSeen);
router.get('/roller/:id', rollerAuthMiddleware, orderController.getOrder);

// The rollers' own dated notes on an order
router.post('/roller/:id/notes', rollerAuthMiddleware, orderController.addRollerNote);
router.put('/roller/:id/notes/:noteId', rollerAuthMiddleware, orderController.updateRollerNote);
router.delete('/roller/:id/notes/:noteId', rollerAuthMiddleware, orderController.deleteRollerNote);

// CRM-only list — the controller pins it to billed and delivered sell orders
router.get('/crm/list', crmAuthMiddleware, orderController.getAllOrders);

// Which raks hold this order's items — feeds the roller's "pick the raks"
// dialog shown on the way to "rolled"; admins can look too
router.get('/:id/rak-allocation', roleAuth('admin', 'roller'), orderController.getRakAllocation);

// What can still be returned from a sell order — feeds the admin's return form
router.get('/:id/returnable', authMiddleware, orderController.getReturnable);

// Orders - Both admin and salesman can access (with restrictions in controller)
router.post('/', placeAuthMiddleware, orderController.createOrder);
router.get('/', readAuthMiddleware, orderController.getAllOrders);
router.get('/:id', readAuthMiddleware, orderController.getOrder);

// Status update - Admin, salesman, roller and accounts manager (with restrictions in controller)
router.put('/:id/status', statusAuthMiddleware, orderController.updateOrderStatus);

// Revert status — Admin, and rollers for "rolled" → "to roll" (enforced in controller)
router.put('/:id/revert-status', roleAuth('admin', 'roller'), orderController.revertOrderStatus);

// Cancellation workflow
router.post('/:id/cancel-request', placeAuthMiddleware, orderController.requestCancellation);
router.put('/:id/cancel-approve', cancelApproveAuthMiddleware, orderController.approveCancellation);
router.put('/:id/cancel-reject', authMiddleware, orderController.rejectCancellation);

// Admin only routes
router.put('/:id', authMiddleware, orderController.updateOrder);
router.delete('/:id', authMiddleware, orderController.deleteOrder);

module.exports = router;

