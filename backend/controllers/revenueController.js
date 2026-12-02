// Money collected, day by day: one day, one week (Monday to Sunday) or one calendar month, chosen by date. "Collected" is the same
// as everywhere else: payments marked paid, by the day they were paid (a refunded payment no longer counts). Days are cut at midnight
// in the branch's own time zone.
const mongoose = require('mongoose');
const Branch = require('../models/Branch');
const MemberPayment = require('../models/MemberPayment');
const { DEFAULT_TZ, zoneOf, startOfDay, dayKey } = require('../utils/zonedTime');
const q = require('../utils/query');

const DAY = 86400000;
const VIEWS = ['day', 'week', 'month'];
const MAX_DAY_PAYMENTS = 200;

// Calendar days are handled as "midnight UTC of that date", which no time zone or clock change can shift.
const calendar = (key) => new Date(`${key}T00:00:00Z`);
const keyOf = (c) => c.toISOString().slice(0, 10);
const plus = (c, days) => new Date(c.getTime() + days * DAY);

/** The calendar days [first, after) of the period holding `date`, and of the one before it. */
const periods = (view, date) => {
  if (view === 'day') return { first: date, after: plus(date, 1), prevFirst: plus(date, -1) };
  if (view === 'week') {
    const monday = plus(date, -((date.getUTCDay() + 6) % 7));
    return { first: monday, after: plus(monday, 7), prevFirst: plus(monday, -7) };
  }
  const [y, m] = [date.getUTCFullYear(), date.getUTCMonth()];
  return { first: new Date(Date.UTC(y, m, 1)), after: new Date(Date.UTC(y, m + 1, 1)), prevFirst: new Date(Date.UTC(y, m - 1, 1)) };
};

const sum = (rows) => rows.reduce((n, r) => n + r.amount, 0);

exports.get = async (req, res) => {
  const view = q.oneOf(req.query.view, VIEWS, 'view') || 'month';
  const asked = q.str(req.query.date, 'date', 10);
  if (asked !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(asked) || Number.isNaN(calendar(asked).getTime()) || keyOf(calendar(asked)) !== asked)) {
    return res.status(400).json({ message: 'date must look like 2026-11-29' });
  }

  const match = { tenantId: new mongoose.Types.ObjectId(req.scope.tenantId) };
  if (req.scope.branchId) {
    if (!mongoose.isValidObjectId(req.scope.branchId)) return res.status(400).json({ message: 'One of the values in your request is not valid.' });
    match.branchId = new mongoose.Types.ObjectId(req.scope.branchId);
  }
  const tz = match.branchId ? zoneOf(await Branch.findOne({ _id: match.branchId, tenantId: match.tenantId }).select('timezone').lean()) : DEFAULT_TZ;

  const now = new Date();
  const today = dayKey(now, tz);
  const date = asked || today;
  const { first, after, prevFirst } = periods(view, calendar(date));
  // The instant a calendar day begins in the branch's zone (found from its midday, which every zone agrees is that date).
  const instant = (c) => startOfDay(new Date(c.getTime() + DAY / 2), tz);
  const from = instant(first);
  const to = instant(after);
  // A period still running is compared with the same stretch of the one before, not with the whole of it.
  const prevFrom = instant(prevFirst);
  const prevTo = now >= to ? from : new Date(Math.min(from.getTime(), prevFrom.getTime() + Math.max(0, now.getTime() - from.getTime())));

  const paid = (a, b) => ({ ...match, status: 'paid', paidAt: { $gte: a, $lt: b } });
  const [byDay, byMethod, previous, payments] = await Promise.all([
    MemberPayment.aggregate([
      { $match: paid(from, to) },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt', timezone: tz } }, amount: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    MemberPayment.aggregate([{ $match: paid(from, to) }, { $group: { _id: '$method', amount: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { amount: -1 } }]),
    MemberPayment.aggregate([{ $match: paid(prevFrom, prevTo) }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
    // A single day also lists the payments themselves.
    view === 'day'
      ? MemberPayment.find(paid(from, to)).sort({ paidAt: -1 }).limit(MAX_DAY_PAYMENTS).select('amount method paidAt memberId invoiceNumber').populate('memberId', 'name memberCode').lean()
      : null,
  ]);

  const rows = new Map(byDay.map((r) => [r._id, r]));
  const days = [];
  for (let c = first; c < after; c = plus(c, 1)) {
    const key = keyOf(c);
    days.push({ date: key, amount: rows.get(key)?.amount || 0, count: rows.get(key)?.count || 0, future: key > today });
  }
  const total = sum(days);
  const before = previous[0]?.amount || 0;

  return res.json({
    view,
    date,
    today,
    timezone: tz,
    from: days[0].date,
    to: days[days.length - 1].date,
    total,
    count: days.reduce((n, d) => n + d.count, 0),
    previousTotal: before,
    // Nothing to compare with when the period has not begun, or the one before collected nothing.
    changePct: from <= now && before > 0 ? Math.round(((total - before) / before) * 100) : null,
    days,
    byMethod: byMethod.map((m) => ({ method: m._id, amount: m.amount, count: m.count })),
    ...(payments ? { payments: payments.map((p) => ({ _id: p._id, amount: p.amount, method: p.method, paidAt: p.paidAt, invoiceNumber: p.invoiceNumber, member: p.memberId ? { name: p.memberId.name, memberCode: p.memberId.memberCode } : null })) } : {}),
  });
};

module.exports.__test = { periods, keyOf, calendar };
