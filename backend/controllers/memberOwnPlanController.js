// Plans a member writes for themselves, and passing them to other members of the same gym with a short code. Nobody browses other
// members: you can only open a plan whose code somebody gave you.
const crypto = require('crypto');
const mongoose = require('mongoose');
const MemberPlan = require('../models/MemberPlan');
const PlanShare = require('../models/PlanShare');
const { SCHEMAS, DISCLAIMER } = require('../utils/planGenerator');

const TYPES = ['workout', 'diet'];
// What the member wrote, or saved from a code. Generated plans are not here: they can carry notes drawn from the member's own health
// details, which must not travel to someone else. Trainer plans were written for one person for the same reason.
const OWN = ['member', 'shared'];
const MAX_OWN_PLANS = 30;
const SHARE_DAYS = 90;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to mistype
const CODE_LENGTH = 8;

const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[\s-]/g, '');

const parseContent = (type, content, res) => {
  const parsed = SCHEMAS[type].safeParse(content);
  if (parsed.success) return { ...parsed.data, disclaimer: DISCLAIMER };
  const errors = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  res.status(400).json({ message: `Invalid plan: ${errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join('; ')}`, errors });
  return null;
};

const findOwn = (req) => (mongoose.isValidObjectId(req.params.id)
  ? MemberPlan.findOne({ _id: req.params.id, memberId: req.member._id, source: { $in: OWN }, isActive: { $ne: false } })
  : null);

const view = (p, share) => ({
  _id: p._id, type: p.type, source: p.source, content: p.content, sharedByName: p.sharedByName || null, createdAt: p.createdAt, updatedAt: p.updatedAt,
  share: share ? { code: share.code, expiresAt: share.expiresAt } : null,
});

exports.list = async (req, res) => {
  const [plans, shares] = await Promise.all([
    MemberPlan.find({ memberId: req.member._id, source: { $in: OWN }, isActive: { $ne: false } }).sort({ updatedAt: -1 }).limit(MAX_OWN_PLANS * 2).lean(),
    PlanShare.find({ memberId: req.member._id, expiresAt: { $gt: new Date() } }).select('planId code expiresAt').lean(),
  ]);
  const byPlan = new Map(shares.map((s) => [String(s.planId), s]));
  res.json({ plans: plans.map((p) => view(p, byPlan.get(String(p._id)))), limit: MAX_OWN_PLANS });
};

const roomFor = async (req, res) => {
  const n = await MemberPlan.countDocuments({ memberId: req.member._id, source: { $in: OWN }, isActive: { $ne: false } });
  if (n < MAX_OWN_PLANS) return true;
  res.status(409).json({ message: `You can keep ${MAX_OWN_PLANS} plans of your own. Delete one to make room.` });
  return false;
};

exports.create = async (req, res) => {
  const { type, content } = req.body || {};
  if (!TYPES.includes(type)) return res.status(400).json({ message: 'type must be "workout" or "diet".' });
  const clean = parseContent(type, content, res);
  if (!clean || !(await roomFor(req, res))) return undefined;
  const plan = await MemberPlan.create({ tenantId: req.member.tenantId, branchId: req.member.branchId, memberId: req.member._id, type, source: 'member', content: clean });
  return res.status(201).json(view(plan));
};

exports.update = async (req, res) => {
  const plan = await findOwn(req);
  if (!plan) return res.status(404).json({ message: 'Plan not found' });
  const clean = parseContent(plan.type, req.body?.content, res);
  if (!clean) return undefined;
  plan.content = clean;
  plan.markModified('content');
  await plan.save();
  return res.json(view(plan, await PlanShare.findOne({ memberId: req.member._id, planId: plan._id, expiresAt: { $gt: new Date() } }).lean()));
};

exports.remove = async (req, res) => {
  const plan = await findOwn(req);
  if (!plan) return res.status(404).json({ message: 'Plan not found' });
  plan.isActive = false;
  await Promise.all([plan.save(), PlanShare.deleteMany({ memberId: req.member._id, planId: plan._id })]);
  return res.json({ message: 'Plan deleted' });
};

// A new code, or the same one again with the plan as it is now.
exports.share = async (req, res) => {
  const plan = await findOwn(req);
  if (!plan) return res.status(404).json({ message: 'Plan not found' });
  const expiresAt = new Date(Date.now() + SHARE_DAYS * 86400000);
  const snapshot = {
    tenantId: req.member.tenantId, branchId: req.member.branchId, type: plan.type, content: plan.content,
    sharedByName: String(req.member.name || '').trim().split(/\s+/)[0] || '', expiresAt,
  };
  let share = null;
  for (let attempt = 0; attempt < 5 && !share; attempt += 1) {
    const existing = await PlanShare.findOne({ memberId: req.member._id, planId: plan._id });
    try {
      if (existing) { existing.set(snapshot); existing.markModified('content'); share = await existing.save(); }
      else share = await PlanShare.create({ ...snapshot, memberId: req.member._id, planId: plan._id, code: newCode() });
    } catch (err) {
      if (err.code !== 11000) throw err; // two taps at once, or (vanishingly rare) a code already in use: try again
    }
  }
  if (!share) return res.status(409).json({ message: 'Could not make a share code. Please try again.' });
  return res.status(201).json({ code: share.code, expiresAt: share.expiresAt });
};

exports.stopSharing = async (req, res) => {
  const plan = await findOwn(req);
  if (!plan) return res.status(404).json({ message: 'Plan not found' });
  await PlanShare.deleteMany({ memberId: req.member._id, planId: plan._id });
  return res.json({ message: 'Sharing stopped. The code no longer works.' });
};

// Only a live code of the member's own gym. Every other case gets one answer, so a code from another gym looks like a typo.
const findShare = (req) => {
  const code = cleanCode(req.body?.code);
  if (code.length !== CODE_LENGTH) return null;
  return PlanShare.findOne({ code, tenantId: req.member.tenantId, expiresAt: { $gt: new Date() } }).lean();
};
const NO_CODE = { message: 'No plan found for that code. Check it, or ask for a new one.' };

exports.preview = async (req, res) => {
  const share = await findShare(req);
  if (!share) return res.status(404).json(NO_CODE);
  return res.json({ type: share.type, content: share.content, sharedByName: share.sharedByName, mine: String(share.memberId) === String(req.member._id) });
};

exports.save = async (req, res) => {
  const share = await findShare(req);
  if (!share) return res.status(404).json(NO_CODE);
  if (String(share.memberId) === String(req.member._id)) return res.status(400).json({ message: 'This is your own plan.' });
  const already = await MemberPlan.findOne({ memberId: req.member._id, source: 'shared', sharedFromShareId: share._id, isActive: { $ne: false } });
  if (already) return res.json(view(already));
  if (!(await roomFor(req, res))) return undefined;
  const plan = await MemberPlan.create({
    tenantId: req.member.tenantId, branchId: req.member.branchId, memberId: req.member._id, type: share.type, source: 'shared',
    content: share.content, sharedByName: share.sharedByName, sharedFromShareId: share._id,
  });
  return res.status(201).json(view(plan));
};

module.exports.__test = { cleanCode, MAX_OWN_PLANS };
