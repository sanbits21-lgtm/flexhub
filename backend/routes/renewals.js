const express = require('express');
const router = express.Router();
const { protect, requireRole, scopeContext } = require('../middleware/auth');
const { attachFeatures, requireFeature } = require('../middleware/features');
const c = require('../controllers/renewalController');

// Staff checking the payments members made from their app. Reading and rejecting stay possible if the gym switches the member side
// off, so nothing a member already paid is left unanswered.
router.use(protect, scopeContext, attachFeatures, requireRole('tenant-admin', 'branch-manager'));
router.get('/', c.list);
router.post('/:id/confirm', requireFeature('features:upiPayments'), c.confirm);
router.post('/:id/reject', c.reject);

module.exports = router;
