const mongoose = require('mongoose');
const Member = require('../models/Member');
const Equipment = require('../models/Equipment');
const MemberPlan = require('../models/MemberPlan');
const { buildMemberFilter } = require('./memberController');
const { generatePlan, buildProfile, SCHEMAS, DISCLAIMER } = require('../utils/planGenerator');
const { logAudit } = require('../utils/audit');
const q = require('../utils/query');

// Trainers, branch managers and tenant admins writing plans for a member. Scope is the
// same one the Members page uses (buildMemberFilter): a trainer reaches only the members
// assigned to them, a branch manager their branch, a tenant admin their gym.
const findMember = (req) => Member.findOne({ ...buildMemberFilter(req), _id: req.params.id, isActive: true }).select('-password');

const TYPES = ['workout', 'diet'];
const BODY_TYPES = ['lean', 'athletic', 'heavy'];
const MAX_RECIPIENTS = 200;
const AUDIENCE_FIELDS = 'name memberCode branchId bodyType fitnessGoal experienceLevel dietPreference';

exports.list = async (req, res) => {
  const member = await findMember(req);
  if (!member) return res.status(404).json({ message: 'Member not found' });
  const plans = await MemberPlan.find({ memberId: member._id, source: 'staff', isActive: { $ne: false } })
    .sort({ createdAt: -1 })
    .limit(20)
    .select('type content createdAt createdByName');
  // Newest per type is what the member sees; older ones stay as history for editing.
  const current = {};
  plans.forEach((p) => { if (!current[p.type]) current[p.type] = p; });
  res.json({ current, history: plans });
};

// A starting point for the editor: the same generator the member app uses, but returned
// unsaved so staff can adjust it before it reaches the member.
exports.draft = async (req, res) => {
  const type = req.body?.type;
  if (!TYPES.includes(type)) return res.status(400).json({ message: 'type must be "workout" or "diet".' });
  const member = await findMember(req);
  if (!member) return res.status(404).json({ message: 'Member not found' });

  const days = Math.min(Math.max(Number(req.body?.daysPerWeek) || 3, 1), 5);
  const equipment = (await Equipment.find({ tenantId: member.tenantId, branchId: member.branchId, status: 'operational' }).select('name')).map((e) => e.name);
  const { source, content } = await generatePlan({
    type,
    profile: buildProfile(member, equipment, days),
    allowAi: req.features?.['features:aiPlans'] !== false,
  });
  res.json({ source, content });
};

exports.create = async (req, res) => {
  const { type, content } = req.body || {};
  if (!TYPES.includes(type)) return res.status(400).json({ message: 'type must be "workout" or "diet".' });
  const parsed = SCHEMAS[type].safeParse(content);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return res.status(400).json({ message: `Invalid plan: ${errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join('; ')}`, errors });
  }
  const member = await findMember(req);
  if (!member) return res.status(404).json({ message: 'Member not found' });

  const plan = await MemberPlan.create({
    tenantId: member.tenantId,
    branchId: member.branchId,
    memberId: member._id,
    type,
    source: 'staff',
    // The standard disclaimer is always attached server-side; staff cannot save a plan
    // that drops it, and the member app relies on it being present.
    content: { ...parsed.data, disclaimer: DISCLAIMER },
    createdBy: req.user._id,
    createdByName: req.user.name,
  });
  logAudit(req, 'ASSIGN_MEMBER_PLAN', { type: 'Member', id: member._id, metadata: { planType: type, planId: plan._id } });
  res.status(201).json(plan);
};

// Withdraws a plan from the member's app. The record stays for the audit trail.
exports.withdraw = async (req, res) => {
  const member = await findMember(req);
  if (!member) return res.status(404).json({ message: 'Member not found' });
  const plan = await MemberPlan.findOneAndUpdate(
    { _id: req.params.planId, memberId: member._id, source: 'staff', isActive: { $ne: false } },
    { isActive: false },
    { returnDocument: 'after' },
  );
  if (!plan) return res.status(404).json({ message: 'Plan not found' });
  logAudit(req, 'WITHDRAW_MEMBER_PLAN', { type: 'Member', id: member._id, metadata: { planType: plan.type, planId: plan._id } });
  res.json({ message: 'Plan withdrawn' });
};

// The members a plan could be sent to, narrowed by what a trainer knows about them. The same reach as everywhere else: a trainer
// sees the members assigned to them, a branch manager their branch, the owner the gym.
exports.audience = async (req, res) => {
  const filter = { ...buildMemberFilter(req), isActive: true };
  const wanted = [
    ['bodyType', 'bodyType', [...BODY_TYPES, 'unset']],
    ['goal', 'fitnessGoal', ['lose_fat', 'build_muscle', 'stay_fit', 'improve_endurance']],
    ['level', 'experienceLevel', ['beginner', 'intermediate', 'advanced']],
    ['diet', 'dietPreference', ['veg', 'eggetarian', 'non_veg', 'vegan']],
  ];
  for (const [param, field, allowed] of wanted) {
    const value = q.oneOf(req.query[param], allowed, param);
    if (value) filter[field] = value === 'unset' ? null : value;
  }
  const members = await Member.find(filter).select(AUDIENCE_FIELDS).sort({ name: 1 }).limit(500).lean();
  res.json({ members, maxRecipients: MAX_RECIPIENTS });
};

exports.setBodyType = async (req, res) => {
  const { bodyType } = req.body || {};
  if (bodyType !== null && bodyType !== '' && !BODY_TYPES.includes(bodyType)) return res.status(400).json({ message: `bodyType must be one of ${BODY_TYPES.join(', ')}, or empty.` });
  const member = await findMember(req);
  if (!member) return res.status(404).json({ message: 'Member not found' });
  await Member.updateOne({ _id: member._id }, bodyType ? { $set: { bodyType } } : { $unset: { bodyType: '' } });
  logAudit(req, 'SET_BODY_TYPE', { type: 'Member', id: member._id, metadata: { bodyType: bodyType || null } });
  res.json({ _id: member._id, bodyType: bodyType || null });
};

// One plan to many members: each gets their own copy, which can be changed or withdrawn on its own.
exports.createForMany = async (req, res) => {
  const { type, content, memberIds } = req.body || {};
  if (!TYPES.includes(type)) return res.status(400).json({ message: 'type must be "workout" or "diet".' });
  const ids = Array.isArray(memberIds) ? [...new Set(memberIds.map(String))] : [];
  if (!ids.length || ids.length > MAX_RECIPIENTS || !ids.every((i) => mongoose.isValidObjectId(i))) {
    return res.status(400).json({ message: `Choose between 1 and ${MAX_RECIPIENTS} members.` });
  }
  const parsed = SCHEMAS[type].safeParse(content);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return res.status(400).json({ message: `Invalid plan: ${errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join('; ')}`, errors });
  }
  const members = await Member.find({ ...buildMemberFilter(req), _id: { $in: ids }, isActive: true }).select('tenantId branchId').lean();
  // All or nothing: sending to "most of them" would leave the trainer not knowing who missed out.
  if (members.length !== ids.length) return res.status(400).json({ message: 'Some of those members are not yours to write plans for. Refresh the list and try again.' });
  await MemberPlan.insertMany(members.map((m) => ({
    tenantId: m.tenantId, branchId: m.branchId, memberId: m._id, type, source: 'staff',
    content: { ...parsed.data, disclaimer: DISCLAIMER }, createdBy: req.user._id, createdByName: req.user.name,
  })));
  logAudit(req, 'ASSIGN_PLAN_TO_MANY', { type: 'MemberPlan', metadata: { planType: type, title: parsed.data.title, members: members.length, memberIds: members.map((m) => m._id) } });
  res.status(201).json({ sent: members.length });
};
