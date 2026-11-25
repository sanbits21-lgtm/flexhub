// Distance between two points on the earth, in metres (haversine). Plenty accurate for "is this phone near the gym".
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

const distanceMetres = (a, b) => {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Phone GPS is good to roughly 5-20 m outdoors and much worse indoors, and phone geofencing is only dependable from about
// 100 m, so the default circle is wide on purpose. A gym can tighten or widen it, within these limits.
const DEFAULT_RADIUS_M = 100;
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 300;
// A reading that says it could be off by more than this proves nothing, so it is refused rather than guessed at.
const MAX_ACCURACY_M = 100;
// Automatic check-in counts someone as a visitor only after they have stayed this long, so walking or driving past does not.
const DWELL_MS = 15 * 60 * 1000;
// An arrival that was never confirmed or ended (phone off, app removed) is forgotten after this long.
const ARRIVAL_STALE_MS = 6 * 60 * 60 * 1000;

const validPoint = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

module.exports = { distanceMetres, validPoint, DEFAULT_RADIUS_M, MIN_RADIUS_M, MAX_RADIUS_M, MAX_ACCURACY_M, DWELL_MS, ARRIVAL_STALE_MS };
