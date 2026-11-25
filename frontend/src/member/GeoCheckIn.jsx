import { useCallback, useEffect, useState } from 'react';
import { memberApi, errorText } from './api';
import { Banner, Btn, Card, ErrorText, Muted, Pill, Section } from './ui';

// A browser can only read the phone's position while the app is open, so here the member taps "I'm at the gym".
// (The mobile app can do it automatically on arrival.) The position goes to the server for one comparison with the gym's
// location and is not stored. Turning this on is the member's own choice and can be undone here at any time.

const readPosition = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('This phone or browser cannot share its location.')); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => reject(new Error(e.code === 1
      ? 'Location is blocked for this app. Allow it in your browser settings, then try again.'
      : 'Could not read your location. Step outside or near a window and try again.')),
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
  );
});

export default function GeoCheckIn() {
  const [geo, setGeo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    try { setGeo((await memberApi.get('/member-app/geo')).data); setError(''); } catch (err) { setError(errorText(err, 'Could not load check-in by location.')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setBusy(true); setError(''); setDone('');
    try { await fn(); await load(); } catch (err) { setError(err.response ? errorText(err) : err.message); } finally { setBusy(false); }
  };

  const setOptIn = (enabled) => run(async () => { await memberApi.put('/member-app/geo', { enabled }); });
  const arrive = () => run(async () => {
    const pos = await readPosition();
    const { data } = await memberApi.post('/member-app/geo/check-in', pos);
    setDone(data.action === 'already-checked-in' ? 'You are already checked in.' : 'Checked in. Have a great workout!');
  });
  const leave = () => run(async () => {
    const { data } = await memberApi.post('/member-app/geo/check-out');
    setDone(data.action === 'checked-out' ? 'Checked out. See you next time!' : 'You were not checked in.');
  });

  if (!geo) return error ? <ErrorText>{error}</ErrorText> : null;
  return (
    <>
      <Section title="Check in with your phone" />
      <Card className="space-y-3">
        {!geo.available && <Banner tone="warn">Your gym has not set its location yet, so use the QR pass at the front desk.</Banner>}
        {geo.available && !geo.enabled && (
          <>
            <Muted>
              Tap one button when you arrive and you are checked in. To do this the app asks your phone where it is, only when you tap. Your
              position is compared with the gym's on our server and is <strong>not saved</strong>: only the check-in time is. You can turn this
              off any time.
            </Muted>
            <Btn busy={busy} onClick={() => setOptIn(true)}>Turn on check-in by location</Btn>
          </>
        )}
        {geo.available && geo.enabled && (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">{geo.checkedIn ? 'You are checked in' : 'Not checked in'}</p>
              <Pill tone={geo.checkedIn ? 'success' : 'neutral'}>{geo.checkedIn ? 'Inside' : 'Outside'}</Pill>
            </div>
            {geo.checkedIn
              ? <Btn kind="secondary" busy={busy} onClick={leave}>Check out</Btn>
              : <Btn busy={busy} onClick={arrive}>I'm at the gym</Btn>}
            <Muted>Works within about {geo.radiusM} m of the gym. If it says you are too far, try again from the entrance.</Muted>
            <button type="button" onClick={() => setOptIn(false)} disabled={busy} className="text-sm text-gray-500 underline dark:text-gray-400">Turn off check-in by location</button>
          </>
        )}
        {done && <Banner tone="success">{done}</Banner>}
        <ErrorText>{error}</ErrorText>
      </Card>
    </>
  );
}
