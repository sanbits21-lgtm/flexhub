const express = require('express');
const router = express.Router();
const { protect, requireRole, scopeContext } = require('../middleware/auth');
const { getSummary, getAlerts, getBranches, getPlatform } = require('../controllers/dashboardController');
const { getOverview } = require('../controllers/dashboardOverviewController');
const { attachFeatures } = require('../middleware/features');

router.use(protect, scopeContext);
router.get('/summary', getSummary);
router.get('/alerts', requireRole('tenant-admin', 'branch-manager'), getAlerts);
router.get('/branches', requireRole('tenant-admin'), getBranches);
// The branch dashboard's numbers in one answer: the owner (whole gym, or one branch) and a branch manager (their branch).
router.get('/overview', requireRole('tenant-admin', 'branch-manager'), attachFeatures, getOverview);
router.get('/platform', requireRole('super-admin', 'platform-admin'), getPlatform);

module.exports = router;
