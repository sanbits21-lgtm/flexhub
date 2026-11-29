const express = require('express');
const router = express.Router();
const { protect, requireRole, scopeContext } = require('../middleware/auth');
const { attachFeatures, requireFeature } = require('../middleware/features');
const c = require('../controllers/whatsappController');

// What Meta sends to the gym's own address (delivery receipts, a member replying STOP). Public by necessity: Meta cannot sign in.
// It is protected by the unguessable id in the address, the setup token, and (when saved) Meta's signature on every body.
router.get('/hook/:hookId', c.hookVerify);
router.post('/hook/:hookId', c.hookReceive);

router.use(protect, scopeContext, attachFeatures, requireFeature('features:whatsappBulk'));

// Connecting the account and choosing templates: the gym owner only.
router.get('/config', requireRole('tenant-admin'), c.getConfig);
router.put('/config', requireRole('tenant-admin'), c.saveConfig);
router.post('/config/check', requireRole('tenant-admin'), c.check);
router.delete('/config', requireRole('tenant-admin'), c.disconnect);
router.get('/templates', requireRole('tenant-admin'), c.templates);
router.post('/test', requireRole('tenant-admin'), c.test);

// Sending reminders and seeing what happened: the owner, and a branch manager for their own branch.
const sender = requireRole('tenant-admin', 'branch-manager');
router.get('/status', sender, c.getConfig);
router.post('/preview', sender, c.preview);
router.post('/send', sender, c.send);
router.get('/messages', sender, c.messages);

// The gym's own campaigns: the owner builds them; a branch manager can run them for their own branch.
router.get('/campaigns', sender, c.listCampaigns);
router.post('/campaigns', requireRole('tenant-admin'), c.createCampaign);
router.put('/campaigns/:id', requireRole('tenant-admin'), c.updateCampaign);
router.delete('/campaigns/:id', requireRole('tenant-admin'), c.deleteCampaign);
router.post('/campaigns/:id/test', requireRole('tenant-admin'), c.campaignTest);
router.post('/campaigns/:id/preview', sender, c.campaignPreview);
router.post('/campaigns/:id/send', sender, c.campaignSend);

module.exports = router;
