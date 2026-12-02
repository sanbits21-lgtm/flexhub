// "When is the gym busy?" for members, so they can choose when to come.
//
// What a member is told is deliberately coarse. They see how busy each hour usually is and how busy it is now, never a head count.
// The split between men and women appears only when the owner has switched it on AND enough people are inside that it cannot point
// at anyone: a small number inside a gym identifies a person, and "one woman is there right now" is a safety risk.
const Attendance = require('../models/Attendance');
const Branch = require('../models/Branch');
const Tenant = require('../models/Tenant');
const { zoneOf, offsetMs, partsIn } = require('../utils/zonedTime');

const HOUR = 3600000;
const DAY = 86400000;
const WEEKS = 4;
const INSIDE_WINDOW_MS = 3 * HOUR; // the same "still inside" rule as the staff dashboard
const ASSUMED_VISIT_MS = 75 * 60000; // for a visit with no check-out
const LONGEST_VISIT_MS = 4 * HOUR;
const MIN_VISITS = 30; // fewer than this in four weeks says nothing about a pattern
// The gender split: at least this many inside, this many of each, and the gender recorded for at least this share of them.
const SPLIT_MIN_INSIDE = 10;
const SPLIT_MIN_EACH = 3;
const SPLIT_MIN_KNOWN = 0.7;
const PATTERN_TTL_MS = 10 * 60000;

const levelOf = (share) => (share < 0.34 ? 'quiet' : share < 0.67 ? 'moderate' : 'busy');

/**
 * Average number of people present in each hour of each weekday, from visits. Returns { grid[7][24], peak, visits }.
 * A visit counts toward an hour by the part of that hour it covers.
 */
const pattern = (visits, tz, since, now) => {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const v of visits) {
    const start = v.checkInAt.getTime();
    const out = v.checkOutAt ? v.checkOutAt.getTime() : 0;
    const end = out > start && out - start <= LONGEST_VISIT_MS ? out : start + ASSUMED_VISIT_MS;
    const shift = offsetMs(v.checkInAt, tz); // the zone's clock, as if it were UTC
    for (let t = start + shift; t < end + shift;) {
      const next = Math.floor(t / HOUR) * HOUR + HOUR;
      const part = (Math.min(next, end + shift) - t) / HOUR;
      const local = new Date(t);
      grid[local.getUTCDay()][local.getUTCHours()] += part;
      t = next;
    }
  }
  // How many of each weekday the window holds, so each cell is an average.
  const occurrences = new Array(7).fill(0);
  for (let t = since.getTime(); t < now.getTime(); t += DAY) occurrences[new Date(t + offsetMs(new Date(t), tz)).getUTCDay()] += 1;
  let peak = 0;
  grid.forEach((hours, d) => hours.forEach((n, h) => { const avg = n / Math.max(1, occurrences[d]); grid[d][h] = avg; if (avg > peak) peak = avg; }));
  return { grid, peak, visits: visits.length };
};

// The four-week pattern changes slowly and every member asks for it: work it out once per branch every ten minutes.
const cache = new Map();
const branchPattern = async (tenantId, branchId, tz, now) => {
  const key = `${branchId}|${tz}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < PATTERN_TTL_MS) return hit.value;
  const since = new Date(now.getTime() - WEEKS * 7 * DAY);
  const visits = await Attendance.find({ tenantId, branchId, checkInAt: { $gte: since, $lt: now } }).select('checkInAt checkOutAt -_id').lean();
  const value = pattern(visits, tz, since, now);
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: now.getTime(), value });
  return value;
};

const genderSplit = (genders) => {
  const inside = genders.length;
  const female = genders.filter((g) => g === 'female').length;
  const male = genders.filter((g) => g === 'male').length;
  if (inside < SPLIT_MIN_INSIDE || female < SPLIT_MIN_EACH || male < SPLIT_MIN_EACH || (female + male) / inside < SPLIT_MIN_KNOWN) return null;
  // To the nearest ten, so that one person arriving or leaving cannot be read off it.
  const femalePct = Math.min(90, Math.max(10, Math.round((female / (female + male)) * 10) * 10));
  return { femalePct, malePct: 100 - femalePct };
};

exports.get = async (req, res) => {
  const { tenantId, branchId } = req.member;
  const [branch, tenant] = await Promise.all([
    Branch.findOne({ _id: branchId, tenantId }).select('name timezone').lean(),
    Tenant.findById(tenantId).select('showGenderSplit').lean(),
  ]);
  const tz = zoneOf(branch);
  const now = new Date();
  const [{ grid, peak, visits }, inside] = await Promise.all([
    branchPattern(tenantId, branchId, tz, now),
    Attendance.find({ tenantId, branchId, checkOutAt: null, checkInAt: { $gte: new Date(now.getTime() - INSIDE_WINDOW_MS) } })
      .select('memberId').populate('memberId', 'gender').lean(),
  ]);
  // One person who checked in twice is one person.
  const people = new Map(inside.filter((r) => r.memberId).map((r) => [String(r.memberId._id), r.memberId.gender]));

  const enoughData = visits >= MIN_VISITS && peak > 0;
  const local = partsIn(now, tz);
  const today = new Date(Date.UTC(+local.year, +local.month - 1, +local.day)).getUTCDay();
  const hour = Number(local.hour);

  // Only the hours the gym is actually used, the same for every day so the days line up.
  const used = Array.from({ length: 24 }, (_, h) => grid.some((d) => d[h] >= 0.25));
  const first = used.indexOf(true);
  const last = used.lastIndexOf(true);
  const hours = enoughData && first >= 0 ? Array.from({ length: last - first + 1 }, (_, i) => first + i) : [];
  const days = enoughData ? grid.map((d, weekday) => ({
    weekday,
    hours: hours.map((h) => ({ hour: h, level: Math.round((d[h] / peak) * 100), label: levelOf(d[h] / peak) })),
  })) : [];
  // Today's quietest times still to come, among hours that normally have someone there.
  const quietest = enoughData
    ? hours.filter((h) => h > hour && grid[today][h] >= 0.25).sort((a, b) => grid[today][a] - grid[today][b] || a - b).slice(0, 3).sort((a, b) => a - b)
    : [];

  res.json({
    branchName: branch?.name || '',
    timezone: tz,
    weeks: WEEKS,
    today,
    hour,
    now: {
      // Compared with this gym's own busiest hour. Without enough history only "nobody / somebody" could be said, so nothing is.
      level: enoughData ? levelOf(people.size / Math.max(1, peak)) : null,
      genderSplit: tenant?.showGenderSplit ? genderSplit([...people.values()]) : null,
    },
    enoughData,
    days,
    quietest,
  });
};

module.exports.__test = { pattern, genderSplit, levelOf, clearCache: () => cache.clear() };
