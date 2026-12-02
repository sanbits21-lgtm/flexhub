import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { memberApi, errorText } from '../api';
import { useLoad } from '../useLoad';
import { Banner, Btn, Card, EmptyState, ErrorText, Field, LoadState, Loading, Muted, Pill, Screen } from '../ui';
import { fmtDate } from '../format';

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

// Pay the gym by UPI, send the transaction number, and the gym confirms it. The membership changes only once they have.
export default function Renew() {
  const { data, loading, error, stale, reload } = useLoad('renewal', () => memberApi.get('/member-app/renewal').then((r) => r.data));
  const [planId, setPlanId] = useState('');
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  if (loading) return <Loading />;
  const plans = data?.plans || [];
  const plan = plans.find((p) => p._id === planId) || plans.find((p) => p.current) || plans[0];
  const request = data?.request;
  const waiting = request?.status === 'awaiting_confirmation';

  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setProblem('');
    try {
      await memberApi.post('/member-app/renewal', { membershipPlanId: plan._id, utr: utr.trim() });
      setUtr('');
      await reload();
    } catch (err) { setProblem(errorText(err, 'Could not send it.')); } finally { setBusy(false); }
  };
  const withdraw = async () => {
    if (!window.confirm('Withdraw this request? Do this only if you have not paid, or you typed the wrong number.')) return;
    setBusy(true); setProblem('');
    try { await memberApi.delete(`/member-app/renewal/${request._id}`); await reload(); } catch (err) { setProblem(errorText(err, 'Could not withdraw it.')); } finally { setBusy(false); }
  };

  return (
    <Screen title="Renew" subtitle={data?.membership?.end ? `Your plan ${data.membership.status === 'expired' ? 'ended' : 'ends'} ${fmtDate(data.membership.end)}` : 'Your membership'}>
      <LoadState error={error} stale={stale} onRetry={reload} />
      {request?.status === 'confirmed' && <Banner tone="success">Your payment of {rupees(request.amount)} for {request.planName} was confirmed.</Banner>}
      {request?.status === 'rejected' && <Banner tone="warn">The gym could not accept your payment of {rupees(request.amount)}: {request.reason}</Banner>}
      <ErrorText>{problem}</ErrorText>

      {data && (waiting ? (
        <Card className="space-y-2">
          <Pill tone="warn">Waiting for the gym</Pill>
          <p className="text-lg font-extrabold text-gray-900 dark:text-gray-100">{rupees(request.amount)} · {request.planName}</p>
          <Muted>Transaction {request.utr}, sent {fmtDate(request.createdAt)}. Your membership extends when the gym confirms the payment.</Muted>
          <Btn kind="secondary" busy={busy} onClick={withdraw}>Withdraw</Btn>
        </Card>
      ) : !data.account || !plans.length ? (
        <Card><EmptyState title="Renew at the front desk" text="Your gym is not taking payments in the app yet." /></Card>
      ) : (
        <>
          <Card className="space-y-2">
            <p className="font-bold text-gray-900 dark:text-gray-100">1. Choose a plan</p>
            {plans.map((p) => (
              <label key={p._id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${plan._id === p._id ? 'border-accent-strong dark:border-accent' : 'border-gray-200 dark:border-gray-700'}`}>
                <input type="radio" name="plan" checked={plan._id === p._id} onChange={() => setPlanId(p._id)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-gray-900 dark:text-gray-100">{p.name}{p.current ? ' (your plan)' : ''}</span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">Would run until {fmtDate(p.newEnd)}</span>
                </span>
                <span className="font-extrabold text-gray-900 dark:text-gray-100">{rupees(p.price)}</span>
              </label>
            ))}
          </Card>
          <Card className="space-y-3 text-center">
            <p className="text-left font-bold text-gray-900 dark:text-gray-100">2. Pay {rupees(plan.price)}</p>
            <a href={plan.upiLink} className="block rounded-xl bg-accent-strong px-4 py-3 font-bold text-white dark:bg-accent dark:text-accent-ink">Pay with a UPI app</a>
            <Muted>On another screen? Scan this with your UPI app.</Muted>
            <div className="mx-auto w-fit rounded-xl bg-white p-3"><QRCodeSVG value={plan.upiLink} size={180} level="M" /></div>
            <Muted>Paying to <span className="font-semibold">{data.account.upiId}</span> ({data.account.payeeName})</Muted>
          </Card>
          <Card>
            <form onSubmit={send} className="space-y-3">
              <p className="font-bold text-gray-900 dark:text-gray-100">3. Tell the gym</p>
              <Field label="Transaction number (UTR)" hint="The 12 digits your payment app shows after paying." inputMode="numeric" value={utr} maxLength={12} onChange={(e) => setUtr(e.target.value.replace(/\D/g, ''))} />
              <Btn type="submit" className="w-full" busy={busy} disabled={utr.length !== 12 || stale}>I have paid</Btn>
            </form>
          </Card>
        </>
      ))}
    </Screen>
  );
}
