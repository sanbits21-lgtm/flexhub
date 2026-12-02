import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Banner, Button, Card, EmptyState, ErrorText, Field, LoadError, Loading, Muted, Pill, Row, Screen } from '../../components/ui';
import { QrCode } from '../../components/QrCode';
import { api, type RenewalOptions } from '../../lib/api';
import { confirmAction, say } from '../../lib/dialog';
import { fmtDate, rupees } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { colors } from '../../lib/theme';

// Pay the gym by UPI, send the transaction number, and the gym confirms it. The membership changes only once they have.
export default function Renew() {
  const { data, loading, error, reload } = useLoad(() => api.get<RenewalOptions>('/member-app/renewal'));
  const [planId, setPlanId] = useState('');
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (loading && !data) return <Loading />;
  const plans = data?.plans ?? [];
  const plan = plans.find((p) => p._id === planId) ?? plans.find((p) => p.current) ?? plans[0];
  const request = data?.request;
  const waiting = request?.status === 'awaiting_confirmation';

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setProblem(null);
    try { await work(); await reload(); } catch (e) { setProblem(e instanceof Error ? e.message : 'That did not work.'); } finally { setBusy(false); }
  };
  const send = () => run(async () => { await api.post('/member-app/renewal', { membershipPlanId: plan!._id, utr: utr.trim() }); setUtr(''); });
  const withdraw = async () => {
    if (await confirmAction('Withdraw this request?', 'Do this only if you have not paid, or typed the wrong number.', 'Withdraw')) await run(() => api.delete(`/member-app/renewal/${request!._id}`));
  };
  const pay = () => Linking.openURL(plan!.upiLink!).catch(() => say('No UPI app found', `Pay ${data?.account?.upiId} from any UPI app, then enter the transaction number.`));

  return (
    <Screen title="Renew" subtitle={data?.membership.end ? `Your plan ${data.membership.status === 'expired' ? 'ended' : 'ends'} ${fmtDate(data.membership.end)}` : 'Your membership'} onRefresh={reload}>
      <LoadError message={error} onRetry={reload} />
      {request?.status === 'confirmed' && <Banner tone="success">{`Your payment of ${rupees(request.amount)} for ${request.planName} was confirmed.`}</Banner>}
      {request?.status === 'rejected' && <Banner tone="warn">{`The gym could not accept your payment of ${rupees(request.amount)}: ${request.reason}`}</Banner>}
      <ErrorText>{problem}</ErrorText>

      {data && (waiting && request ? (
        <Card style={{ gap: 10 }}>
          <Pill label="Waiting for the gym" tone="warn" />
          <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 18 }}>{`${rupees(request.amount)} · ${request.planName}`}</Text>
          <Muted>{`Transaction ${request.utr}, sent ${fmtDate(request.createdAt)}. Your membership extends when the gym confirms the payment.`}</Muted>
          <Button title="Withdraw" kind="secondary" busy={busy} onPress={withdraw} />
        </Card>
      ) : !data.account || !plan ? (
        <Card><EmptyState icon="wallet-outline" title="Renew at the front desk" text="Your gym is not taking payments in the app yet." /></Card>
      ) : (
        <>
          <Card style={{ paddingVertical: 4 }}>
            {plans.map((p, i) => (
              <Row key={p._id} icon={p._id === plan._id ? 'radio-button-on' : 'radio-button-off'} tone={p._id === plan._id ? 'accent' : undefined}
                title={`${p.name}${p.current ? ' (your plan)' : ''}`} subtitle={`Would run until ${fmtDate(p.newEnd)}`}
                right={<Text style={{ color: colors.ink, fontWeight: '800' }}>{rupees(p.price)}</Text>} onPress={() => setPlanId(p._id)} last={i === plans.length - 1} />
            ))}
          </Card>
          <Card style={{ gap: 12, alignItems: 'center' }}>
            <Button title={`Pay ${rupees(plan.price)} with a UPI app`} icon="wallet" onPress={pay} />
            <Muted>Or scan with another phone</Muted>
            <QrCode value={plan.upiLink!} size={180} />
            <View><Muted>{`Paying to ${data.account.upiId} (${data.account.payeeName})`}</Muted></View>
          </Card>
          <Card style={{ gap: 4 }}>
            <Field label="Transaction number (UTR)" hint="The 12 digits your payment app shows after paying." value={utr} onChangeText={(v) => setUtr(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={12} />
            <Button title="I have paid" busy={busy} disabled={utr.length !== 12} onPress={send} />
          </Card>
        </>
      ))}
    </Screen>
  );
}
