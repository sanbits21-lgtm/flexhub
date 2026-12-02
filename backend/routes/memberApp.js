const express = require('express');
const router = express.Router();
const { protect, scopeContext } = require('../middleware/auth');
const { attachFeatures, requireFeature } = require('../middleware/features');
const c = require('../controllers/memberAppController');
const progress = require('../controllers/memberProgressController');
const ratings = require('../controllers/ratingController');
const notices = require('../controllers/memberNoticeController');
const busy = require('../controllers/busyController');
const ownPlans = require('../controllers/memberOwnPlanController');
const renewal = require('../controllers/renewalController');
const { validate, schemas } = require('../middleware/validate');

// Member-only API for the mobile app. A separate router (rather than loosening
// /api/equipment and /api/staff, which are staff-only on purpose) keeps the member's
// reach to exactly what is listed here, all pinned to their own tenant and branch.
const memberOnly = (req, res, next) => {
  if (req.actorType !== 'member') return res.status(403).json({ message: 'Forbidden' });
  next();
};

router.use(protect, scopeContext, attachFeatures);

// Photos are also readable by staff of the same gym, so this one is not member-only.
router.get('/photo/:memberId', c.getPhoto);

router.use(memberOnly);
router.get('/me', c.getProfile);
router.put('/me', c.updateProfile);
router.put('/me/photo', c.uploadPhoto);
// The member's own choice about promotional WhatsApp messages from the gym (offers, wishes). Only offered when the gym uses WhatsApp.
router.put('/me/whatsapp', requireFeature('features:whatsappBulk'), c.setWhatsappConsent);
router.put('/me/password', c.changePassword);
router.delete('/me', c.deleteAccount);
router.get('/equipment', requireFeature('pages:equipment'), c.listEquipment);
router.get('/trainers', c.listTrainers);
router.get('/sessions', c.mySessions);
router.post('/sessions/:id/cancel', requireFeature('features:personalTraining'), c.cancelMySession);
router.get('/pass', requireFeature('features:qrCheckIn'), c.pass);
// Check-in by the phone's location: opt-in, and the position is checked on the server and never stored. It records attendance, so it
// also needs the gym's attendance switch on (with attendance off there is no useful half-enabled state, as for the QR scan).
router.get('/geo', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.geoStatus);
router.put('/geo', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.setGeoOptIn);
router.post('/geo/check-in', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.geoCheckIn);
router.post('/geo/arrive', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.geoArrive);
router.post('/geo/confirm', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.geoConfirm);
router.post('/geo/check-out', requireFeature('features:geoCheckIn'), requireFeature('pages:attendance'), c.geoCheckOut);
router.get('/payments', requireFeature('features:memberPayments'), c.myPayments);
router.get('/plans', c.getPlans);
router.get('/notices', notices.list);
router.post('/notices/read-all', notices.markAllRead);
router.post('/notices/:id/read', notices.markRead);
router.post('/plans/generate', c.generate);

// How busy the branch usually is, and now. Built from attendance, so it needs that switched on too.
router.get('/busy', requireFeature('features:peakHours'), requireFeature('pages:attendance'), busy.get);

// Plans the member writes, and passing them on with a share code.
const sharing = requireFeature('features:planSharing');
router.get('/my-plans', sharing, ownPlans.list);
router.post('/my-plans', sharing, ownPlans.create);
router.put('/my-plans/:id', sharing, ownPlans.update);
router.delete('/my-plans/:id', sharing, ownPlans.remove);
router.post('/my-plans/:id/share', sharing, ownPlans.share);
router.delete('/my-plans/:id/share', sharing, ownPlans.stopSharing);
router.post('/shared-plans/preview', sharing, ownPlans.preview);
router.post('/shared-plans/save', sharing, ownPlans.save);

// Paying for the next period by UPI; staff confirm it (routes/renewals.js).
const renewing = [requireFeature('features:memberRenewal'), requireFeature('features:upiPayments')];
router.get('/renewal', ...renewing, renewal.options);
router.post('/renewal', ...renewing, validate(schemas.renewalSubmit), renewal.submit);
router.delete('/renewal/:id', ...renewing, renewal.cancel);

// Own body changes and badges (private to the member).
router.get('/progress', progress.get);
router.post('/progress', progress.add);
router.delete('/progress/:entryId', progress.remove);

// Rating the gym and its trainers (a per-gym feature).
router.get('/ratings', requireFeature('features:ratings'), ratings.overview);
router.put('/ratings/gym', requireFeature('features:ratings'), ratings.rateGym);
router.delete('/ratings/gym', requireFeature('features:ratings'), ratings.withdrawGym);
router.put('/ratings/trainers/:trainerId', requireFeature('features:ratings'), ratings.rateTrainer);
router.delete('/ratings/trainers/:trainerId', requireFeature('features:ratings'), ratings.withdrawTrainer);

module.exports = router;
