import { useEffect, useState } from 'react';
import { renewalsAPI } from '../../services/api';

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const day = (d) => (d ? new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
const when = (d) => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const LABEL = { awaiting_confirmation: 'Waiting', confirmed: 'Confirmed', rejected: 'Rejected', cancelled: 'Withdrawn' };

// Members who paid from their app. Check the money arrived in the gym's account (the transaction number is shown), then confirm:
// the membership extends and the payment is recorded.
export default function RenewalRequests() {
  const [status, setStatus] = useState('awaiting_confirmation');
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { ok, text }

  const load = (s = status) => renewalsAPI.list({ status: s }).then((r) => setRows(r.data.requests)).catch((e) => { setRows([]); setMessage({ ok: false, text: e.response?.data?.message || 'Could not load the requests.' }); });
  useEffect(() => { setRows(null); load(status); }, [status]);

  const act = async (r, work, text) => {
    setBusy(r._id); setMessage(null);
    try { await work(); setMessage({ ok: true, text }); } catch (e) { setMessage({ ok: false, text: e.response?.data?.message || 'That did not work.' }); }
    await load();
    setBusy('');
  };
  const confirm = (r) => {
    if (!window.confirm(`Have you seen ${rupees(r.amount)} (transaction ${r.utr}) arrive in ${r.upiId}?\n\nConfirming extends ${r.member?.name}'s membership and records the payment.`)) return;
    act(r, () => renewalsAPI.confirm(r._id), `${r.member?.name}'s membership is renewed.`);
  };
  const reject = (r) => {
    const reason = window.prompt(`Why is ${r.member?.name}'s payment not accepted? They will see this.`, 'Payment not received');
    if (!reason?.trim()) return;
    act(r, () => renewalsAPI.reject(r._id, reason.trim()), 'Request rejected.');
  };

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">Renewal payments</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Paid by members from their app. Check your UPI account before confirming.</p>
        </div>
        <select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border px-3 py-1.5 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
          <option value="awaiting_confirmation">Waiting</option>
          <option value="confirmed">Confirmed</option>
          <option value="rejected">Rejected</option>
          <option value="all">All</option>
        </select>
      </div>
      {message && <p role="status" className={`text-sm ${message.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{message.text}</p>}
      {!rows ? <p className="text-sm text-gray-500">Loading...</p> : rows.length === 0 ? (
        <p className="rounded-2xl border border-gray-200 p-6 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">{status === 'awaiting_confirmation' ? 'No payments are waiting.' : 'Nothing to show.'}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r._id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
              <div className="min-w-[14rem] flex-1">
                <p className="font-semibold text-gray-900 dark:text-gray-100">{r.member?.name || 'Member'} <span className="text-xs font-normal text-gray-500">{r.member?.memberCode}</span></p>
                <p className="text-sm text-gray-500 dark:text-gray-400">{r.planName} · plan ends {day(r.member?.membershipEnd)} · {r.member?.phone}</p>
              </div>
              <div>
                <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{rupees(r.amount)}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Transaction <span className="font-mono">{r.utr}</span></p>
                <p className="text-xs text-gray-500 dark:text-gray-400">To {r.upiId} · sent {when(r.createdAt)}</p>
              </div>
              {r.status === 'awaiting_confirmation' ? (
                <div className="flex gap-2">
                  <button type="button" disabled={!!busy} onClick={() => confirm(r)} className="rounded-xl bg-accent-strong px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-accent dark:text-accent-ink">{busy === r._id ? 'Working...' : 'Confirm'}</button>
                  <button type="button" disabled={!!busy} onClick={() => reject(r)} className="rounded-xl border px-4 py-2 text-sm text-red-600 disabled:opacity-50 dark:border-gray-600 dark:text-red-400">Reject</button>
                </div>
              ) : (
                <p className="text-sm text-gray-500 dark:text-gray-400">{LABEL[r.status]}{r.decidedByName ? ` by ${r.decidedByName}` : ''}{r.reason ? `: ${r.reason}` : ''}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
