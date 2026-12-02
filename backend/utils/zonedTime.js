// Dates as a branch sees them, in its own time zone.

// Building a formatter is slow, and one screen can name thousands of times: build one per time zone and keep it. (An unknown zone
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

const validTz = (tz) => { try { formatterFor(tz); return true; } catch { return false; } };
// The gyms' clock. Hosts and containers usually run in UTC, where an Indian gym's "today" and "this month" start at 5:30 in the
// morning. APP_TZ changes it for a deployment somewhere else.
const DEFAULT_TZ = process.env.APP_TZ && validTz(process.env.APP_TZ) ? process.env.APP_TZ : 'Asia/Kolkata';
const zoneOf = (branch) => (branch?.timezone && validTz(branch.timezone) ? branch.timezone : DEFAULT_TZ);

const partsIn = (d, tz) => {
  const o = {};
  formatterFor(tz).formatToParts(d).forEach((p) => { o[p.type] = p.value; });
  return o;
};
/** How far ahead of UTC the zone's clock is at the instant `d`, in milliseconds. */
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

/** The instant the calendar day written "2026-11-30" begins in `tz`. */
const dayStart = (key, tz) => startOfDay(new Date(`${key}T12:00:00Z`), tz);
const monthKey = (d, tz) => dayKey(d, tz).slice(0, 7);

/**
 * The `n` calendar months ending with the one that holds `at`, oldest first: each with its "2026-11" key, a short label and the
 * instants it starts and ends in `tz`.
 */
const monthsIn = (n, at, tz) => {
  const [year, month] = monthKey(at, tz).split('-').map(Number);
  const first = (back) => new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 10);
  return Array.from({ length: n }, (_, i) => {
    const back = n - 1 - i;
    const key = first(back).slice(0, 7);
    return {
      key,
      label: new Date(`${first(back)}T12:00:00Z`).toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
      start: dayStart(first(back), tz),
      end: new Date(dayStart(first(back - 1), tz).getTime() - 1),
    };
  });
};

module.exports = { DEFAULT_TZ, validTz, zoneOf, partsIn, offsetMs, startOfDay, dayKey, dayStart, monthKey, monthsIn };
