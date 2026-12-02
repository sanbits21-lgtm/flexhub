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

const DEFAULT_TZ = 'Asia/Kolkata';
const validTz = (tz) => { try { formatterFor(tz); return true; } catch { return false; } };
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

module.exports = { DEFAULT_TZ, validTz, zoneOf, partsIn, offsetMs, startOfDay, dayKey };
