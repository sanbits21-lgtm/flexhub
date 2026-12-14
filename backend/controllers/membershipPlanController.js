const MembershipPlan = require('../models/MembershipPlan');
const { usableAtFilter, readPlanBranches } = require('../utils/planBranches');
const { logAudit } = require('../utils/audit');
const { sendList } = require('../utils/paginate');
const { durationProblem } = require('../utils/planDuration');

const tenantOnlyFilter = (req) => ({ tenantId: req.scope.tenantId });

// A plan with no branches listed is visible everywhere; otherwise only at the branches it names. A
// branch-manager's scope always carries their branchId; a tenant-admin only gets one when drilling into a
// branch via ?branchId=.
exports.list = async (req, res) => {
  const filter = tenantOnlyFilter(req);
  if (req.scope.branchId) Object.assign(filter, usableAtFilter(req.scope.branchId));
  await sendList(res, req, MembershipPlan, filter);
};

exports.create = async (req, res) => {
  const { name, durationUnit, durationCount, durationPeriod, price, description, features } = req.body;
  const lengthProblem = durationProblem({ durationUnit, durationCount, durationPeriod });
  if (lengthProblem) return res.status(400).json({ message: lengthProblem });
  const branches = await readPlanBranches(req.body, req.scope.tenantId);
  if (branches.error) return res.status(400).json({ message: branches.error });
  const custom = durationUnit === 'custom';
  const plan = await MembershipPlan.create({
    tenantId: req.scope.tenantId, branchIds: branches.ids || [], name, durationUnit, price, description, features,
    ...(custom ? { durationCount: Number(durationCount), durationPeriod } : {}),
  });
  logAudit(req, 'CREATE_MEMBERSHIP_PLAN', { type: 'MembershipPlan', id: plan._id });
  res.status(201).json(plan);
};

exports.update = async (req, res) => {
  const { name, durationUnit, durationCount, durationPeriod, price, description, features, isActive } = req.body;
  const existing = await MembershipPlan.findOne({ _id: req.params.id, ...tenantOnlyFilter(req) }).select('durationUnit durationCount durationPeriod');
  if (!existing) return res.status(404).json({ message: 'Membership plan not found' });
  // The length that will result: what was sent, else what the plan has now. Members already on the plan keep their end dates.
  const next = {
    durationUnit: durationUnit ?? existing.durationUnit,
    durationCount: durationCount ?? existing.durationCount,
    durationPeriod: durationPeriod ?? existing.durationPeriod,
  };
  const lengthProblem = durationProblem(next);
  if (lengthProblem) return res.status(400).json({ message: lengthProblem });
  const branches = await readPlanBranches(req.body, req.scope.tenantId);
  if (branches.error) return res.status(400).json({ message: branches.error });
  const changes = { name, durationUnit, price, description, features, isActive };
  if (next.durationUnit === 'custom') Object.assign(changes, { durationCount: Number(next.durationCount), durationPeriod: next.durationPeriod });
  if (branches.ids !== undefined) changes.branchIds = branches.ids; // left alone when the request does not mention branches
  const update = next.durationUnit === 'custom' ? changes : { $set: changes, $unset: { durationCount: 1, durationPeriod: 1 } }; // a ready-made length carries no count
  const plan = await MembershipPlan.findOneAndUpdate({ _id: req.params.id, ...tenantOnlyFilter(req) }, update, { returnDocument: 'after' });
  if (!plan) return res.status(404).json({ message: 'Membership plan not found' });
  logAudit(req, 'UPDATE_MEMBERSHIP_PLAN', { type: 'MembershipPlan', id: plan._id });
  res.json(plan);
};

exports.remove = async (req, res) => {
  const plan = await MembershipPlan.findOneAndUpdate(
    { _id: req.params.id, ...tenantOnlyFilter(req) },
    { isActive: false },
    { returnDocument: 'after' }
  );
  if (!plan) return res.status(404).json({ message: 'Membership plan not found' });
  logAudit(req, 'DEACTIVATE_MEMBERSHIP_PLAN', { type: 'MembershipPlan', id: plan._id });
  res.json({ message: 'Membership plan deactivated' });
};
