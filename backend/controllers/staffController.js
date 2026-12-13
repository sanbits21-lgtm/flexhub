const User = require('../models/User');
const { revokeActor } = require('../utils/sessions');
const Member = require('../models/Member');
const MemberPayment = require('../models/MemberPayment');
const Branch = require('../models/Branch');
const { logAudit } = require('../utils/audit');
const { sendList } = require('../utils/paginate');
const q = require('../utils/query');
const { generateTempPassword } = require('../utils/tempPassword');
const { phoneEditProblem } = require('../utils/phoneNumber');
const { liftLock } = require('../utils/signInLock');
const Tenant = require('../models/Tenant');
const { gymLoginUrl } = require('../utils/links');
const credentialEmail = require('../utils/credentialEmail');

// Lists staff within the caller's scope (tenant-admin sees managers+trainers across the
// tenant; branch-manager sees trainers in their own branch).
exports.list = async (req, res) => {
  const filter = { ...req.scope };
  delete filter.trainerId;
  const role = q.oneOf(req.query.role, ['branch-manager', 'trainer'], 'role');
  filter.role = role || { $in: ['branch-manager', 'trainer'] };

  await sendList(res, req, User, filter, { select: '-password' });
};

// Tenant-admin only: per-trainer collections (sum of paid payments from members
// assigned to that trainer, via Member.assignedTrainerId) alongside salary.
exports.trainerReport = async (req, res) => {
  const filter = { ...req.scope, role: 'trainer' };
  delete filter.trainerId;

  const trainers = await User.find(filter).select('-password').populate('branchId', 'name').sort({ name: 1 });
  const trainerIds = trainers.map((t) => t._id);

  const members = await Member.find({ assignedTrainerId: { $in: trainerIds }, isActive: true }).select('_id assignedTrainerId');
  const memberIdsByTrainer = {};
  members.forEach((m) => {
    const key = m.assignedTrainerId.toString();
    (memberIdsByTrainer[key] ||= []).push(m._id);
  });

  const collectionsAgg = await MemberPayment.aggregate([
    { $match: { memberId: { $in: members.map((m) => m._id) }, status: 'paid' } },
    { $group: { _id: '$memberId', total: { $sum: '$amount' } } },
  ]);
  const amountByMember = {};
  collectionsAgg.forEach((c) => { amountByMember[c._id.toString()] = c.total; });

  const report = trainers.map((t) => {
    const memberIds = memberIdsByTrainer[t._id.toString()] || [];
    const collections = memberIds.reduce((sum, mId) => sum + (amountByMember[mId.toString()] || 0), 0);
    return {
      _id: t._id,
      name: t.name,
      email: t.email,
      branchName: t.branchId?.name,
      specialization: t.specialization,
      salary: t.salary,
      assignedMemberCount: memberIds.length,
      collections,
    };
  });
  res.json(report);
};

// Branch-manager creates a trainer in their own branch (implicit). Tenant-admin isn't
// locked to one branch, so they must pick one — validated against their own tenant,
// same pattern as memberController.create / equipmentController.create.
exports.createTrainer = async (req, res) => {
  const { name, email, phone, password, specialization } = req.body;
  let branchId = req.scope.branchId;

  if (req.user.role === 'tenant-admin') {
    if (!req.body.branchId) return res.status(400).json({ message: 'branchId is required' });
    const branch = await Branch.findOne({ _id: req.body.branchId, tenantId: req.scope.tenantId });
    if (!branch) return res.status(400).json({ message: 'Branch not found for this tenant' });
    branchId = req.body.branchId;
  }

  const trainer = await User.create({
    name, email, phone, password, specialization,
    role: 'trainer',
    tenantId: req.scope.tenantId,
    branchId,
  });
  logAudit(req, 'CREATE_TRAINER', { type: 'User', id: trainer._id });
  res.status(201).json({ ...trainer.toObject(), password: undefined });
};

exports.update = async (req, res) => {
  const { name, phone, specialization, isActive, salary } = req.body;
  const filter = { ...req.scope };
  delete filter.trainerId;
  const badPhone = await phoneEditProblem(User, { _id: req.params.id, ...filter }, phone);
  if (badPhone) return res.status(400).json({ message: badPhone });
  const updateFields = { name, phone, specialization, isActive };
  // Salary is compensation data — only a tenant-admin may set it, never a branch-manager.
  if (req.user.role === 'tenant-admin' && salary !== undefined) updateFields.salary = salary;
  const staffMember = await User.findOneAndUpdate(
    { _id: req.params.id, ...filter },
    updateFields,
    { returnDocument: 'after' }
  ).select('-password');
  if (!staffMember) return res.status(404).json({ message: 'Staff member not found' });
  logAudit(req, 'UPDATE_STAFF', { type: 'User', id: staffMember._id });
  res.json(staffMember);
};

exports.remove = async (req, res) => {
  const filter = { ...req.scope };
  delete filter.trainerId;
  const staffMember = await User.findOneAndUpdate(
    { _id: req.params.id, ...filter },
    { isActive: false },
    { returnDocument: 'after' }
  );
  if (!staffMember) return res.status(404).json({ message: 'Staff member not found' });
  logAudit(req, 'DEACTIVATE_STAFF', { type: 'User', id: staffMember._id });
  res.json({ message: 'Staff member deactivated' });
};

exports.getAssignedMembers = async (req, res) => {
  const trainer = await User.findOne({ _id: req.params.id, ...req.scope, role: 'trainer' });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });
  // Member.assignedTrainerId is the real relationship — see buildMemberFilter comment
  // in memberController.js for why User.assignedMembers is never used for this.
  const members = await Member.find({ assignedTrainerId: trainer._id, isActive: true }).select('name memberCode membershipStatus');
  res.json(members);
};

// Forgotten trainer password. There is no self-service reset (no email/SMS channel yet),
// so a manager issues a temporary one in person. Same shape as a member's app login: shown
// once, never stored readable, and every session the trainer already had is revoked.
// Trainers only: a manager's password is not another manager's to reset.
exports.resetPassword = async (req, res) => {
  const filter = { ...req.scope };
  delete filter.trainerId;
  // The gym owner can reset a trainer or a branch manager; a branch manager only a trainer of their own branch (a manager's
  // password is not another manager's to reset, and never the owner's).
  const roles = req.user.role === 'tenant-admin' ? ['trainer', 'branch-manager'] : ['trainer'];
  const person = await User.findOne({ ...filter, _id: req.params.id, role: { $in: roles }, isActive: true });
  if (!person) return res.status(404).json({ message: roles.length > 1 ? 'Staff member not found' : 'Trainer not found' });
  const password = generateTempPassword();
  person.password = password; // hashed by the model's pre-save hook
  person.passwordResetAt = new Date();
  await person.save();
  await revokeActor('user', person._id);
  await liftLock('user', person); // otherwise a person locked out by wrong guesses is handed a password that still does not work
  // Their sign-in details go to them by email too, so an unexpected reset is noticed and they are never left guessing.
  const tenant = person.tenantId ? await Tenant.findById(person.tenantId).select('name slug') : null;
  const emailed = await credentialEmail({
    to: person.email, name: person.name, gymName: tenant?.name, usernameLabel: 'Email (your username)', username: person.email, password,
    loginUrl: tenant ? gymLoginUrl(tenant, req) : undefined, reason: `${req.user.name} at your gym gave you a temporary password.`,
  });
  logAudit(req, person.role === 'trainer' ? 'RESET_TRAINER_PASSWORD' : 'RESET_MANAGER_PASSWORD', { type: 'User', id: person._id, metadata: { emailed } });
  res.json({ name: person.name, email: person.email, password, emailed });
};
