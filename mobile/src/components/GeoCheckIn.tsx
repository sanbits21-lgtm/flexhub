import { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Banner, Button, Card, ErrorText, Muted, Pill, Section } from './ui';
import { api } from '../lib/api';
import { checkInHere, confirmStay, isWatching, startWatching, stopWatching, type Spot } from '../lib/geofence';
import { colors } from '../lib/theme';

type Geo = {
  enabled: boolean; available: boolean; radiusM: number | null; checkedIn: boolean; checkedInAt: string | null;
  spot: Spot | null;
  pendingSince: string | null; dwellMinutes: number;
};

/**
 * Check in with the phone's location. Opt-in: nothing happens until the member turns it on. Then the phone checks them in
 * by itself on arrival (needs the "Always" location permission), or they can tap the button. The server compares the
 * position with the gym's and keeps only the check-in, never where the member was.
 */
export function GeoCheckIn() {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const g = await api.get<Geo>('/member-app/geo');
      setGeo(g);
      setError(null);
      // The system forgets a geofence in some cases (reboot, an app update): put it back if the member has it on.
      if (g.enabled && g.spot && !(await isWatching())) {
        const r = await startWatching(g.spot);
        setAuto(r.ok);
      } else setAuto(await isWatching());
      if (!g.enabled) await stopWatching();
      // An arrival waiting out its stay: if the time is up and the member is still here, this counts it.
      if (g.enabled && g.pendingSince && Date.now() - new Date(g.pendingSince).getTime() >= g.dwellMinutes * 60_000) {
        const c = await confirmStay();
        if (c.action === 'checked-in') { setNote('You were here for 15 minutes, so you are checked in.'); setGeo(await api.get<Geo>('/member-app/geo')); }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load check-in by location.'); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => { setNote(null); }, [geo?.enabled]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setNote(null);
    try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); }
  };

  const turnOn = () => run(async () => {
    await api.put('/member-app/geo', { enabled: true });
    const g = await api.get<Geo>('/member-app/geo');
    if (g.spot) {
      const r = await startWatching(g.spot);
      if (!r.ok) setNote(r.message);
    }
  });
  const turnOff = () => run(async () => { await api.put('/member-app/geo', { enabled: false }); await stopWatching(); });
  const arrive = () => run(async () => {
    const r = await checkInHere();
    if (r.action === 'refused') setError(r.message);
    else setNote(r.action === 'already-checked-in' ? 'You are already checked in.' : 'Checked in. Have a great workout!');
  });
  const leave = () => run(async () => {
    const r = await api.post<{ action: string }>('/member-app/geo/check-out');
    setNote(r.action === 'checked-out' ? 'Checked out. See you next time!' : 'You were not checked in.');
  });

  if (!geo) return error ? <ErrorText>{error}</ErrorText> : null;
  return (
    <>
      <Section title="Check in with your phone" />
      <Card style={{ gap: 12 }}>
        {!geo.available && <Banner tone="warn">Your gym has not set its location yet, so use the QR pass at the front desk.</Banner>}
        {geo.available && !geo.enabled && (
          <>
            <Muted>
              Be checked in automatically when you arrive at the gym. To do this the app asks your phone where it is, and your position is compared with
              the gym's on our server and is not saved: only the check-in time is. You can turn this off any time.
            </Muted>
            <Button title="Turn on check-in by location" busy={busy} onPress={turnOn} />
          </>
        )}
        {geo.available && geo.enabled && (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>{geo.checkedIn ? 'You are checked in' : 'Not checked in'}</Text>
              <Pill label={geo.checkedIn ? 'Inside' : 'Outside'} tone={geo.checkedIn ? 'success' : 'neutral'} />
            </View>
            {!geo.checkedIn && geo.pendingSince && (
              <Banner tone="info">{`You arrived at ${new Date(geo.pendingSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. You are checked in once you have stayed ${geo.dwellMinutes} minutes, or tap the button now.`}</Banner>
            )}
            {geo.checkedIn ? <Button title="Check out" kind="secondary" busy={busy} onPress={leave} /> : <Button title="I'm at the gym" busy={busy} onPress={arrive} />}
            <Muted>
              {auto
                ? 'Automatic check-in is on: you are checked in after staying 15 minutes near the gym, so walking past does not count, and checked out when you leave. '
                : 'Automatic check-in is off (it needs location set to "Always"), so tap the button when you arrive. '}
              Works within about {geo.radiusM} m of the gym.
              {Platform.OS === 'android' ? ' If you close the app completely, Android may stop watching until you open it again.' : ''}
            </Muted>
            <Button title="Turn off check-in by location" kind="ghost" small busy={busy} onPress={turnOff} />
          </>
        )}
        {note && <Banner tone="info">{note}</Banner>}
        <ErrorText>{error}</ErrorText>
      </Card>
    </>
  );
}
