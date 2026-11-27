import { useState } from 'react';
import { Text, View } from 'react-native';
import { Banner, Button, Card, Choice, ErrorText, ListSkeleton, Muted, Pill, Row, Screen } from '../../components/ui';
import { BranchBar } from '../../components/BranchBar';
import { api, type MemberRow } from '../../lib/api';
import { useBranch } from '../../lib/branch';
import { say } from '../../lib/dialog';
import { expiryText } from '../../lib/format';
import { useGymName } from '../../lib/gym';
import { useLoad } from '../../lib/hooks';
import { colors } from '../../lib/theme';
import { openWhatsApp, renewalMessage, waNumber } from '../../lib/whatsapp';

// Remind many members on WhatsApp, one tap each. A person opens each chat and taps send in WhatsApp: WhatsApp does not allow a link to message
// several people at once. Nothing is sent by FitzyClub from here.
type Kind = 'expiring' | 'expired';
const DAY = 86_400_000;

export default function RemindMembers() {
  const gym = useGymName();
  const { scoped, branchId } = useBranch();
  const [kind, setKind] = useState<Kind>('expiring');
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ members: MemberRow[] }>(scoped(`/members?limit=200&${kind === 'expiring' ? 'expiringInDays=7' : 'membershipStatus=expired'}`)),
    [kind, branchId],
  );

  const now = Date.now();
  const people = (data?.members ?? [])
    .filter((m) => m.isActive !== false && m.membershipEnd && !(m as { whatsappOptOut?: boolean }).whatsappOptOut && waNumber(m.phone))
    .filter((m) => (kind === 'expired' ? now - new Date(m.membershipEnd as string).getTime() <= 90 * DAY : true))
    .sort((a, b) => new Date(a.membershipEnd as string).getTime() - new Date(b.membershipEnd as string).getTime());
  const waiting = people.filter((m) => !opened.has(m._id) && !skipped.has(m._id));
  const next = waiting[0];

  const open = async (m: MemberRow) => {
    const ok = await openWhatsApp(m.phone, renewalMessage({ name: m.name, gym, endsOn: m.membershipEnd })).catch(() => false);
    if (!ok) { say('Cannot open WhatsApp', `${m.name}'s phone number does not look like one WhatsApp can use.`); return; }
    setOpened((prev) => new Set(prev).add(m._id));
  };

  return (
    <Screen title="Remind on WhatsApp" subtitle="One tap per member" onRefresh={reload}>
      <BranchBar />
      <Banner tone="info">Tap Open next: WhatsApp opens with the message ready. Tap send there, come back, and tap again. Nothing is sent from here.</Banner>
      <Choice<Kind> label="Who" value={kind} options={[{ value: 'expiring', label: 'Ending in 7 days' }, { value: 'expired', label: 'Already ended' }]} onChange={(k) => { setKind(k); setOpened(new Set()); setSkipped(new Set()); }} />
      <ErrorText>{error}</ErrorText>
      {loading && !data ? <ListSkeleton rows={5} /> : people.length === 0 ? (
        <Card><Muted>No one to remind {kind === 'expiring' ? 'this week' : 'right now'}.</Muted></Card>
      ) : (
        <>
          <Button title={next ? `Open next: ${next.name}` : 'All done'} disabled={!next} onPress={() => { if (next) void open(next); }} />
          {next && <Button title={`Skip ${next.name.split(' ')[0]}`} kind="ghost" small onPress={() => setSkipped((prev) => new Set(prev).add(next._id))} />}
          <Muted>{people.length - waiting.length} of {people.length} done</Muted>
          <Card>
            {people.map((m, i) => (
              <Row
                key={m._id}
                title={m.name}
                subtitle={`${m.phone} | ${kind === 'expired' ? 'ended' : 'ends'} ${expiryText(m.membershipEnd)}`}
                right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {opened.has(m._id) ? <Pill label="Opened" tone="success" /> : skipped.has(m._id) ? <Text style={{ color: colors.muted }}>Skipped</Text> : null}
                </View>}
                onPress={() => { void open(m); }}
                last={i === people.length - 1}
              />
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
