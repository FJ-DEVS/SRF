const express = require('express');
const router = express.Router();
const offerController = require('../controllers/offerController');
const authMiddleware = require('../middleware/auth');
const { roleAuth } = require('../middleware/roleAuth');

// Mega Discount Sale offers. App routes come before '/:id' so they aren't
// taken for an id.
router.get('/customer/my', roleAuth('customer'), offerController.getMyOffersCustomer);
router.get('/salesman/my', roleAuth('salesman'), offerController.getMyOffersSalesman);

// Admin
router.get('/candidates', authMiddleware, offerController.getCandidates);
router.get('/', authMiddleware, offerController.getOffers);
router.post('/', authMiddleware, offerController.createOffer);
router.get('/:id/report', authMiddleware, offerController.getOfferReport);
router.get('/:id', authMiddleware, offerController.getOffer);
router.put('/:id', authMiddleware, offerController.updateOffer);
router.delete('/:id', authMiddleware, offerController.deleteOffer);

module.exports = router;
