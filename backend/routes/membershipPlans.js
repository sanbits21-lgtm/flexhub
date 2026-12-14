const express = require('express');
const router = express.Router();
const { protect, requireRole, scopeContext } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const {
  list, create, update, remove,
} = require('../controllers/membershipPlanController');
const { durationOptions } = require('../utils/planDuration');

router.use(protect, scopeContext, requireRole('tenant-admin', 'branch-manager'));
router.get('/', list);
router.get('/durations', (req, res) => res.json(durationOptions())); // the lengths a plan can have; before '/:id' routes
router.post('/', requireRole('tenant-admin'), validate(schemas.planCreate), create);
router.put('/:id', requireRole('tenant-admin'), validate(schemas.planUpdate), update);
router.delete('/:id', requireRole('tenant-admin'), remove);

module.exports = router;

