import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { ApiError, api, hasToken, setRefresher, setToken } from './api';
import { store } from './storage';

// Automatic check-in: the phone watches for the gym's circle and, on arrival, asks the server to check the member in.
// The phone only sends its position for that one question; the server compares it with the gym's and stores nothing about
// where the member was. A member who has not opted in (server side) is refused whatever the phone does.
//
// The task below MUST be defined when this module loads (not inside a component): when the system wakes the app for a
// geofence event no screen exists yet. app/_layout.tsx imports this file for that reason.
export const GEOFENCE_TASK = 'fitzyclub-gym-geofence';
const TOKEN_KEY = 'flexhub.token';
const REFRESH_KEY = 'flexhub.refresh';
const MIN_FENCE_M = 100; // phone geofencing is not dependable below roughly this

// When the system wakes the app in the background, the sign-in provider is not running. Do just enough of its job to call
// the API: load the saved token, and know how to renew it.
const ensureSignedIn = async (): Promise<boolean> => {
  if (hasToken()) return true;
  const [token, refreshToken] = await Promise.all([store.get(TOKEN_KEY), store.get(REFRESH_KEY)]);
  if (!token || !refreshToken) return false;
  setToken(token);
  setRefresher(async () => {
    const saved = await store.get(REFRESH_KEY);
    if (!saved) return false;
    try {
      const r = await api.post<{ token: string; refreshToken?: string }>('/member-auth/refresh', { refreshToken: saved });
      setToken(r.token);
      await store.set(TOKEN_KEY, r.token);
      if (r.refreshToken) await store.set(REFRESH_KEY, r.refreshToken);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) throw e;
      return false;
    }
  });
  return true;
};

// How long the member must stay before an automatic arrival counts. The server decides (it is 15 minutes); this is only how long
// the phone waits before trying to confirm. The server also counts the visit when the phone reports leaving.
const CONFIRM_AFTER_MS = 15 * 60 * 1000 + 15_000;

export type Arrival = { action: 'checked-in' | 'already-checked-in' } | { action: 'refused'; message: string; code?: string };

/** Reads the phone's position once and asks the server to check the member in. */
export async function checkInHere(): Promise<Arrival> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (!fg.granted) return { action: 'refused', message: 'Location is off for FitzyClub. Allow it in your phone settings.', code: 'permission' };
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  try {
    const r = await api.post<{ action: 'checked-in' | 'already-checked-in' }>('/member-app/geo/check-in', {
      lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined,
    });
    return { action: r.action };
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { action: 'refused', message: err.message || 'Could not check you in.', code: err.code };
  }
}

/** Reads the position once and sends it to an arrive/confirm endpoint. */
async function reportPosition(path: '/member-app/geo/arrive' | '/member-app/geo/confirm'): Promise<{ action?: string; message?: string; code?: string }> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (!fg.granted) return { message: 'Location is off for FitzyClub.', code: 'permission' };
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  try {
    return await api.post(path, { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined });
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { message: err.message, code: err.code };
  }
}

/** Automatic arrival: tells the server, which then waits for a stay of 15 minutes before it counts as a visit. */
export const reportArrival = () => reportPosition('/member-app/geo/arrive');
/** Asks the server to count a waiting arrival (it says "pending" until the stay is long enough, and refuses a phone that has left). */
export const confirmStay = () => reportPosition('/member-app/geo/confirm');

let confirmTimer: ReturnType<typeof setTimeout> | null = null;

TaskManager.defineTask(GEOFENCE_TASK, async ({ data, error }: TaskManager.TaskManagerTaskBody<{ eventType: Location.GeofencingEventType }>) => {
  if (error || !data) return;
  try {
    if (!(await ensureSignedIn())) return;
    if (data.eventType === Location.GeofencingEventType.Enter) {
      const r = await reportArrival();
      // Best effort: the system may stop the app before this fires. Then the visit is counted when the member opens the app
      // (GeoCheckIn confirms a waiting arrival) or, failing that, when the phone reports leaving.
      if (r.action === 'pending') {
        if (confirmTimer) clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => { void confirmStay().catch(() => {}); }, CONFIRM_AFTER_MS);
      }
    } else if (data.eventType === Location.GeofencingEventType.Exit) {
      if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
      await api.post('/member-app/geo/check-out'); // counts the visit if they stayed long enough, drops it if they only passed
    }
  } catch { /* offline or refused: the member can still tap the button or show the QR pass */ }
});

export type Spot = { lat: number; lng: number; radiusM: number; name: string };

export const isWatching = (): Promise<boolean> => Location.hasStartedGeofencingAsync(GEOFENCE_TASK).catch(() => false);

/** Asks for the permissions (foreground first, as the system requires) and starts watching for arrival. */
export async function startWatching(spot: Spot): Promise<{ ok: true } | { ok: false; message: string }> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return { ok: false, message: 'Location was not allowed, so automatic check-in cannot start. You can still tap "I\'m at the gym".' };
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (!bg.granted) return { ok: false, message: 'Automatic check-in needs location set to "Always" (on Android: "Allow all the time"). You can still tap "I\'m at the gym".' };
  await Location.startGeofencingAsync(GEOFENCE_TASK, [{
    identifier: 'gym', latitude: spot.lat, longitude: spot.lng, radius: Math.max(MIN_FENCE_M, spot.radiusM), notifyOnEnter: true, notifyOnExit: true,
  }]);
  return { ok: true };
}

export const stopWatching = async (): Promise<void> => {
  if (await isWatching()) await Location.stopGeofencingAsync(GEOFENCE_TASK).catch(() => {});
};
