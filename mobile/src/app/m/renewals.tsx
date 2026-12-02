import { useState } from 'react';
import { Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { Banner, Button, Card, Choice, EmptyState, ErrorText, Field, Loading, Muted, Screen, Sheet } from '../../components/ui';
import { api, type RenewalRow } from '../../lib/api';
import { useBranch } from '../../lib/branch';
import { confirmAction } from '../../lib/dialog';
import { fmtDate, fmtDateTime, rupees } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { colors } from '../../lib/theme';

const LABEL: Record<RenewalRow['status'], string> = { awaiting_confirmation: 'Waiting', confirmed: 'Confirmed', rejected: 'Rejected', cancelled: 'Withdrawn' };

// Members who paid from their app. Check the money arrived in the gym's account, then confirm: the membership extends and the
// payment is recorded.
export default function Renewals() {
  const { scoped, branchId } = useBranch();
  const [status, setStatus] = useState<'awaiting_confirmation' | 'all'>('awaiting_confirmation');
  const { data, loading, error, reload } = useLoad(() => api.get<{ requests: RenewalRow[] }>(scoped(`/renewal-requests?status=${status}`)), [status, branchId]);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<RenewalRow | null>(null);
  const [reason, setReason] = useState('');

  const act = async (id: string, work: () => Promise<unknown>, done: string) => {
    setBusy(id); setMessage(null);
    try { await work(); setMessage({ ok: true, text: done }); } catch (e) { setMessage({ ok: false, text: e instanceof Error ? e.message : 'That did not work.' }); }
    await reload();
    setBusy('');
  };
  const confirm = async (r: RenewalRow) => {
    const sure = await confirmAction('Money received?', `Have you seen ${rupees(r.amount)} (transaction ${r.utr}) arrive in ${r.upiId}? Confirming extends ${r.member?.name}'s membership.`, 'Confirm');
    if (sure) await act(r._id, () => api.post(`/renewal-requests/${r._id}/confirm`, {}), `${r.member?.name}'s membership is renewed.`);
  };
  const reject = async () => {
    const r = rejecting!;
    setRejecting(null);
    await act(r._id, () => api.post(`/renewal-requests/${r._id}/reject`, { reason: reason.trim() }), 'Request rejected.');
  };

  if (loading && !data) return <Loading />;
  const rows = data?.requests ?? [];
  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Renewal payments' }} />
      <Choice value={status} options={[{ value: 'awaiting_confirmation', label: 'Waiting' }, { value: 'all', label: 'All' }]} onChange={setStatus} />
      <ErrorText>{error}</ErrorText>
      {message ? <Banner tone={message.ok ? 'success' : 'danger'}>{message.text}</Banner> : null}
      {rows.length === 0 && <Card><EmptyState icon="wallet-outline" title={status === 'all' ? 'Nothing yet' : 'No payments are waiting'} /></Card>}
      {rows.map((r) => (
        <Card key={r._id} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ flex: 1, color: colors.ink, fontWeight: '800', fontSize: 16 }}>{r.member?.name ?? 'Member'}</Text>
            <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 16 }}>{rupees(r.amount)}</Text>
          </View>
          <Muted>{`${r.planName} · plan ends ${fmtDate(r.member?.membershipEnd)}`}</Muted>
          <Text selectable style={{ color: colors.ink, fontSize: 14 }}>{`Transaction ${r.utr}`}</Text>
          <Muted>{`To ${r.upiId} · sent ${fmtDateTime(r.createdAt)}`}</Muted>
          {r.status === 'awaiting_confirmation' ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button title="Confirm" small busy={busy === r._id} disabled={!!busy} onPress={() => confirm(r)} />
              <Button title="Reject" small kind="danger" disabled={!!busy} onPress={() => { setReason('Payment not received'); setRejecting(r); }} />
            </View>
          ) : (
            <Muted>{`${LABEL[r.status]}${r.decidedByName ? ` by ${r.decidedByName}` : ''}${r.reason ? `: ${r.reason}` : ''}`}</Muted>
          )}
        </Card>
      ))}
      <Sheet open={!!rejecting} onClose={() => setRejecting(null)} title="Reject this payment">
        <Field label="Reason (the member sees this)" value={reason} onChangeText={setReason} maxLength={200} />
        <Button title="Reject" kind="danger" disabled={!reason.trim()} onPress={reject} />
      </Sheet>
    </Screen>
  );
}
