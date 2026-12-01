const mongoose = require('mongoose');
const Branch = require('../models/Branch');
const Member = require('../models/Member');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const MemberPayment = require('../models/MemberPayment');
const Equipment = require('../models/Equipment');
const ClassSession = require('../models/ClassSession');
const Booking = require('../models/Booking');
const PtSession = require('../models/PtSession');
const { statusFilter } = require('../utils/membershipStatus');
const { deriveSessionStatus } = require('../utils/classSessionStatus');

// One answer for the branch dashboard: every number on the screen, worked out here so the website and the mobile app show the same
// thing. For a branch manager it is their branch; for the owner it is the whole gym, or one branch when ?branchId= is given.
// ?date=YYYY-MM-DD shows a past (or future) day for the day-based cards. Everything is cut at midnight in the branch's own time zone.
//
// How each number is defined (so nobody has to guess what a card means):
//   Today's check-ins   check-ins since midnight, against the same part of yesterday (a past day: the whole day against the day before)
//   Currently inside    checked in within the last 3 hours and not checked out (only meaningful for today)
//   New registrations   members who joined in the last 7 days, against the 7 days before
//   Pending payments    payments still pending: the total, how many, and how many are overdue (pending for 3 days or more)
//   Expiring            active members whose plan ends in the next 7 days
//   Expired this month  members whose plan ended since the 1st of this month
//   Branch performance  engagement: active members who came at least once in the last 30 days, as a share of all active members,
//                       against the 30 days before. (A branch manager sees only their own branch.)
//   Trainer availability  "in session" while a personal-training session or a class of theirs is on; otherwise "available"

const DAY = 86400000;
const HOUR = 3600000;
const INSIDE_WINDOW_MS = 3 * HOUR;
const OVERDUE_AFTER_DAYS = 3;
const DEFAULT_TZ = 'Asia/Kolkata';

// ---------- time zones ----------

// Building a formatter is slow, and one dashboard names some sixty days: build one per time zone and keep it. (An unknown zone
// makes the constructor throw, so only real zones are ever kept.)
const formatters = new Map();
const formatterFor = (tz) => {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    formatters.set(tz, f);
  }
  return f;
};
const partsIn = (d, tz) => {
  const o = {};
  formatterFor(tz).formatToParts(d).forEach((p) => { o[p.type] = p.value; });
  return o;
};
const offsetMs = (d, tz) => {
  const p = partsIn(d, tz);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000;
};
/** The instant a calendar day starts in `tz` (the day that contains `d`). */
const startOfDay = (d, tz) => {
  const p = partsIn(d, tz);
  const local = Date.UTC(+p.year, +p.month - 1, +p.day);
  let t = local - offsetMs(new Date(local), tz);
  t = local - offsetMs(new Date(t), tz);
  return new Date(t);
};
const dayKey = (d, tz) => { const p = partsIn(d, tz); return `${p.year}-${p.month}-${p.day}`; };
const validTz = (tz) => { try { formatterFor(tz); return true; } catch { return false; } };

const pct = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);

// A series of daily counts (oldest first) for the `n` days ending with the day that starts at `endDayStart`, zero-filled.
const dailySeries = (rows, endDayStart, n, tz) => {
  const byDay = new Map(rows.map((r) => [r._id, r.count]));
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(endDayStart.getTime() - (n - 1 - i) * DAY + 12 * HOUR); // noon, so a day length change never lands on the wrong date
    const key = dayKey(day, tz);
    return { date: key, count: byDay.get(key) || 0 };
  });
};

const byDay = (Model, match, field, from, to, tz) => Model.aggregate([
  { $match: { ...match, [field]: { $gte: from, $lt: to } } },
  { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: `$${field}`, timezone: tz } }, count: { $sum: 1 } } },
]);

// ---------- the pieces ----------

const checkinsBlock = async (match, day, now, tz) => {
  const dayEnd = new Date(day.getTime() + DAY);
  const isToday = now >= day && now < dayEnd;
  const upTo = isToday ? now : dayEnd;
  const prevStart = new Date(day.getTime() - DAY);
  const prevUpTo = new Date(prevStart.getTime() + (upTo.getTime() - day.getTime()));
  const [cur, prev, hourly, month] = await Promise.all([
    Attendance.countDocuments({ ...match, checkInAt: { $gte: day, $lt: upTo } }),
    Attendance.countDocuments({ ...match, checkInAt: { $gte: prevStart, $lt: prevUpTo } }),
    Attendance.aggregate([
      { $match: { ...match, checkInAt: { $gte: day, $lt: dayEnd } } },
      { $group: { _id: { $hour: { date: '$checkInAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    byDay(Attendance, match, 'checkInAt', new Date(day.getTime() - 29 * DAY), dayEnd, tz),
  ]);
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: hourly.find((r) => r._id === h)?.count || 0 }));
  const peak = hours.reduce((best, h) => (h.count > best.count ? h : best), { hour: null, count: 0 });
  const week = dailySeries(month, day, 7, tz); // the last seven days of the same thirty
  return {
    value: cur, previous: prev, changePct: pct(cur, prev), series: week,
    trend: { today: hours, week, month: dailySeries(month, day, 30, tz) },
    peak: peak.count ? peak : null,
  };
};

const newMembersBlock = async (match, day, tz) => {
  // One question for both weeks: joins per day over fourteen days, the earlier seven against the later seven.
  const rows = await byDay(Member, match, 'createdAt', new Date(day.getTime() - 13 * DAY), new Date(day.getTime() + DAY), tz);
  const days = dailySeries(rows, day, 14, tz);
  const total = (list) => list.reduce((n, d) => n + d.count, 0);
  const series = days.slice(7);
  const cur = total(series);
  const prev = total(days.slice(0, 7));
  return { value: cur, previous: prev, changePct: pct(cur, prev), series };
};

const paymentsBlock = async (match, now) => {
  const overdueBefore = new Date(now.getTime() - OVERDUE_AFTER_DAYS * DAY);
  const [rows] = await MemberPayment.aggregate([
    { $match: { ...match, status: 'pending' } },
    { $group: {
      _id: null,
      amount: { $sum: '$amount' }, count: { $sum: 1 },
      overdueAmount: { $sum: { $cond: [{ $lte: ['$createdAt', overdueBefore] }, '$amount', 0] } },
      overdueCount: { $sum: { $cond: [{ $lte: ['$createdAt', overdueBefore] }, 1, 0] } },
    } },
  ]);
  return { amount: rows?.amount || 0, count: rows?.count || 0, overdueAmount: rows?.overdueAmount || 0, overdueCount: rows?.overdueCount || 0, overdueAfterDays: OVERDUE_AFTER_DAYS };
};

const classesBlock = async (match, day) => {
  const dayEnd = new Date(day.getTime() + DAY);
  const now = new Date();
  const sessions = await ClassSession.find({ ...match, startAt: { $gte: day, $lt: dayEnd } })
    .sort({ startAt: 1 }).limit(12).populate('classTypeId', 'name defaultCapacity durationMinutes').populate('trainerId', 'name').lean();
  const booked = sessions.length
    ? await Booking.aggregate([{ $match: { classSessionId: { $in: sessions.map((s) => s._id) }, status: { $in: ['booked', 'attended'] } } }, { $group: { _id: '$classSessionId', n: { $sum: 1 } } }])
    : [];
  const counts = new Map(booked.map((b) => [String(b._id), b.n]));
  return sessions.map((s) => {
    const derived = deriveSessionStatus(s, now);
    const live = derived === 'scheduled' && new Date(s.startAt) <= now && now < new Date(s.endAt);
    return {
      id: s._id, name: s.classTypeId?.name || 'Class', startAt: s.startAt, endAt: s.endAt, room: s.room || '',
      trainer: s.trainerId?.name || '', booked: counts.get(String(s._id)) || 0, capacity: s.capacity ?? s.classTypeId?.defaultCapacity ?? null,
      status: derived === 'cancelled' ? 'cancelled' : derived === 'completed' ? 'completed' : live ? 'in-progress' : 'upcoming',
    };
  });
};

const feedBlock = async (match, day, now) => {
  const dayEnd = new Date(day.getTime() + DAY);
  const soon = new Date(now.getTime() + 7 * DAY);
  const rows = await Attendance.find({ ...match, checkInAt: { $gte: day, $lt: dayEnd } })
    .sort({ checkInAt: -1 }).limit(8).populate('memberId', 'name membershipEnd membershipStatus photoUrl').lean();
  return rows.filter((r) => r.memberId).map((r) => {
    const m = r.memberId;
    const end = m.membershipEnd ? new Date(m.membershipEnd) : null;
    const badge = m.membershipStatus === 'frozen' ? 'frozen' : end && end < now ? 'expired' : end && end <= soon ? 'expiring' : 'member';
    return { id: r._id, memberId: m._id, name: m.name, hasPhoto: !!m.photoUrl, checkInAt: r.checkInAt, checkOutAt: r.checkOutAt || null, method: r.method, badge };
  });
};

const trainersBlock = async (match, day, now) => {
  const trainers = await User.find({ tenantId: match.tenantId, role: 'trainer', isActive: true, ...(match.branchId ? { branchId: match.branchId } : {}) })
    .select('name specialization branchId').sort({ name: 1 }).limit(12).lean();
  if (!trainers.length) return [];
  const ids = trainers.map((t) => t._id);
  const dayEnd = new Date(day.getTime() + DAY);
  const window = { startAt: { $lt: dayEnd }, endAt: { $gt: day } };
  const [pt, classes] = await Promise.all([
    PtSession.find({ trainerId: { $in: ids }, status: 'scheduled', ...window }).select('trainerId startAt endAt').lean(),
    ClassSession.find({ trainerId: { $in: ids }, status: 'scheduled', ...window }).select('trainerId startAt endAt').lean(),
  ]);
  const all = [...pt, ...classes];
  const isToday = now >= day && now < dayEnd;
  return trainers.map((t) => {
    const mine = all.filter((s) => String(s.trainerId) === String(t._id));
    const current = isToday ? mine.find((s) => new Date(s.startAt) <= now && now < new Date(s.endAt)) : null;
    const next = isToday ? mine.filter((s) => new Date(s.startAt) > now).sort((a, b) => new Date(a.startAt) - new Date(b.startAt))[0] : null;
    return {
      id: t._id, name: t.name, specialization: t.specialization || '', sessionsToday: mine.length,
      status: isToday ? (current ? 'in-session' : 'available') : null, busyUntil: current ? current.endAt : null, nextAt: next ? next.startAt : null,
    };
  });
};

// Engagement per branch: active members who visited at least once in the window, as a share of active members.
const engagement = async (tenantId, branchIds, now) => {
  const from = new Date(now.getTime() - 30 * DAY);
  const prevFrom = new Date(now.getTime() - 60 * DAY);
  const bMatch = { tenantId, branchId: { $in: branchIds } };
  const visitors = (a, b) => Attendance.aggregate([
    { $match: { ...bMatch, checkInAt: { $gte: a, $lt: b } } },
    { $group: { _id: { b: '$branchId', m: '$memberId' } } },
    { $group: { _id: '$_id.b', n: { $sum: 1 } } },
  ]);
  const [cur, prev, active] = await Promise.all([
    visitors(from, now), visitors(prevFrom, from),
    Member.aggregate([{ $match: { ...bMatch, isActive: true, $and: [statusFilter('active', now)] } }, { $group: { _id: '$branchId', n: { $sum: 1 } } }]),
  ]);
  const get = (rows, id) => rows.find((r) => String(r._id) === String(id))?.n || 0;
  return (id) => {
    const a = get(active, id);
    const c = a ? Math.min(100, Math.round((get(cur, id) / a) * 100)) : 0;
    const p = a ? Math.min(100, Math.round((get(prev, id) / a) * 100)) : 0;
    return { engagementPct: c, deltaPct: a ? c - p : 0, activeMembers: a };
  };
};

const performanceBlock = async (req, now) => {
  const tenantId = new mongoose.Types.ObjectId(req.scope.tenantId);
  // A branch manager sees only their own branch; the owner sees every branch of the gym.
  const filter = { tenantId, isActive: true, ...(req.user.role === 'branch-manager' ? { _id: new mongoose.Types.ObjectId(req.scope.branchId) } : {}) };
  const branches = await Branch.find(filter).select('name').sort({ name: 1 }).limit(12).lean();
  if (!branches.length) return [];
  const score = await engagement(tenantId, branches.map((b) => b._id), now);
  return branches.map((b) => ({ branchId: b._id, name: b.name, ...score(b._id) }));
};

// ---------- the endpoint ----------

exports.getOverview = async (req, res) => {
  const tenantId = new mongoose.Types.ObjectId(req.scope.tenantId);
  const branchId = req.scope.branchId ? new mongoose.Types.ObjectId(req.scope.branchId) : null;
  const match = { tenantId, ...(branchId ? { branchId } : {}) };

  let branch = null;
  if (branchId) branch = await Branch.findOne({ _id: branchId, tenantId }).select('name timezone').lean();
  const tz = branch?.timezone && validTz(branch.timezone) ? branch.timezone : DEFAULT_TZ;

  const now = new Date();
  let day = startOfDay(now, tz);
  if (req.query.date !== undefined) {
    if (typeof req.query.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(req.query.date) || Number.isNaN(new Date(`${req.query.date}T12:00:00Z`).getTime())) {
      return res.status(400).json({ message: 'date must look like 2026-11-29' });
    }
    day = startOfDay(new Date(`${req.query.date}T12:00:00Z`), tz);
  }
  const isToday = startOfDay(now, tz).getTime() === day.getTime();

  const soon = new Date(now.getTime() + 7 * DAY);
  const memberMatch = { ...match, isActive: true };
  const lapse = { ...memberMatch, membershipStatus: { $in: ['active', 'expired'] } };
  const monthStart = new Date(startOfDay(now, tz).getTime() - (Number(partsIn(now, tz).day) - 1) * DAY);

  const [checkins, inside, newMembers, payments, expiring, expiredThisMonth, maintenanceDue, classes, feed, trainers, performance, activeMembers] = await Promise.all([
    checkinsBlock(match, day, now, tz),
    isToday ? Attendance.countDocuments({ ...match, checkOutAt: null, checkInAt: { $gte: new Date(now.getTime() - INSIDE_WINDOW_MS) } }) : Promise.resolve(null),
    newMembersBlock(match, day, tz),
    paymentsBlock(match, now),
    Member.countDocuments({ ...lapse, membershipEnd: { $gte: now, $lte: soon } }),
    Member.countDocuments({ ...lapse, membershipEnd: { $gte: monthStart, $lt: now } }),
    Equipment.countDocuments({ ...match, nextServiceDue: { $lte: now } }),
    classesBlock(match, day),
    feedBlock(match, day, now),
    trainersBlock(match, day, now),
    performanceBlock(req, now),
    Member.countDocuments({ $and: [memberMatch, statusFilter('active', now)] }),
  ]);

  const f = req.features || {};
  const on = (k) => f[k] !== false;
  res.json({
    asOf: now,
    date: dayKey(day, tz),
    isToday,
    timezone: tz,
    branch: branch ? { id: branch._id, name: branch.name } : null,
    // Which parts of the product this gym uses, so the screen can leave out a card for something that is switched off.
    modules: { attendance: on('pages:attendance'), classes: on('pages:classes'), equipment: on('pages:equipment'), payments: true, personalTraining: on('features:personalTraining') },
    kpis: {
      checkins: { value: checkins.value, previous: checkins.previous, changePct: checkins.changePct, series: checkins.series },
      inside: { value: inside, windowHours: INSIDE_WINDOW_MS / HOUR },
      newMembers,
      pendingPayments: payments,
      expiring: { count: expiring, windowDays: 7 },
      activeMembers,
    },
    attendance: { ...checkins.trend, peak: checkins.peak },
    classes,
    feed,
    alerts: { expiredThisMonth, renewalsDue: expiring, pendingOverdue: payments.overdueCount, pendingOverdueAmount: payments.overdueAmount, maintenanceDue },
    performance,
    trainers,
  });
};

module.exports.__test = { startOfDay, pct };
