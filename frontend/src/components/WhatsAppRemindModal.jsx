import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import { membersAPI } from '../services/api';
import { renewalMessage } from '../utils/renewalReminder';
import { whatsappLink } from '../utils/welcomeCard';

// The free way to remind many members: a list of everyone whose plan is ending or has ended, and one tap per person that opens
// WhatsApp with the message already written. WhatsApp does not allow a link to message several people at once, so each chat is opened
// by a person and sent by a person. (For fully automatic sending the gym can connect its own WhatsApp Business account: see the
// WhatsApp page.) Nothing is sent by FitzyClub from here.

const DAY = 86400000;
const inputClass = 'border rounded px-2 py-1 dark:bg-gray-900 dark:border-gray-600 dark:text-gray-100';
const primaryBtn = 'bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover disabled:opacity-50';
const ghostBtn = 'border rounded px-3 py-1.5 text-sm dark:border-gray-600 dark:text-gray-100 disabled:opacity-50';

export default function WhatsAppRemindModal({ open, onClose, gymName, planName, branchId, bulkReady }) {
  const [kind, setKind] = useState('expiring'); // expiring | expired
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(() => new Set()); // member ids whose chat was already opened in this session
  const [skipped, setSkipped] = useState(() => new Set());

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setRows(null); setError('');
    const params = { limit: 200, ...(branchId ? { branchId } : {}) };
    const call = kind === 'expiring' ? membersAPI.list({ ...params, expiringInDays: days }) : membersAPI.list({ ...params, membershipStatus: 'expired' });
    call
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res.data) ? res.data : (res.data.members || res.data.items || []);
        const now = Date.now();
        setRows(list
          .filter((m) => m.isActive !== false && m.membershipEnd)
          .filter((m) => (kind === 'expired' ? now - new Date(m.membershipEnd).getTime() <= 90 * DAY : true))
          .sort((a, b) => new Date(a.membershipEnd) - new Date(b.membershipEnd)));
      })
      .catch(() => { if (!cancelled) setError('Could not load members. Try again.'); });
    return () => { cancelled = true; };
  }, [open, kind, days, branchId]);

  const link = (m) => whatsappLink(m.phone, renewalMessage({ name: m.name, gym: gymName, planName: m.membershipPlanId ? planName(m.membershipPlanId) : '', endsOn: m.membershipEnd }));
  const usable = useMemo(() => (rows || []).filter((m) => !m.whatsappOptOut && link(m)), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = usable.filter((m) => !opened.has(m._id) && !skipped.has(m._id));
  const next = left[0];

  const openChat = (m) => {
    const url = link(m);
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
    setOpened((prev) => new Set(prev).add(m._id));
  };

  return (
    <Modal open={open} onClose={onClose} title="Remind members on WhatsApp" wide>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Tap <span className="font-medium">Open next</span> and WhatsApp opens with the message already written. Read it, tap send in WhatsApp,
          then come back and tap again. Nothing is sent from here.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Who to remind" value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}>
            <option value="expiring">Plan ending soon</option>
            <option value="expired">Plan already ended</option>
          </select>
          {kind === 'expiring' && (
            <select aria-label="Ending within" value={days} onChange={(e) => setDays(Number(e.target.value))} className={inputClass}>
              {[3, 7, 15, 30].map((d) => <option key={d} value={d}>within {d} days</option>)}
            </select>
          )}
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {rows === null ? 'Loading...' : `${usable.length} to remind${rows.length !== usable.length ? ` (${rows.length - usable.length} left out: no usable number, or asked not to be messaged)` : ''} · ${usable.length - left.length} done`}
          </span>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        {rows !== null && usable.length === 0 && !error && (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">No one to remind {kind === 'expiring' ? `in the next ${days} days` : 'right now'}.</p>
        )}

        {usable.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={!next} onClick={() => next && openChat(next)} className={primaryBtn}>
                {next ? `Open next: ${next.name}` : 'All done'}
              </button>
              {next && <button type="button" onClick={() => setSkipped((prev) => new Set(prev).add(next._id))} className={ghostBtn}>Skip {next.name.split(' ')[0]}</button>}
              {(opened.size > 0 || skipped.size > 0) && <button type="button" onClick={() => { setOpened(new Set()); setSkipped(new Set()); }} className={ghostBtn}>Start over</button>}
            </div>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded max-h-80 overflow-y-auto">
              {usable.map((m) => {
                const done = opened.has(m._id);
                return (
                  <li key={m._id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 dark:text-gray-100 truncate">{m.name}</div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">{m.phone} · plan {kind === 'expired' ? 'ended' : 'ends'} {new Date(m.membershipEnd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {done && <span className="text-xs text-green-700 dark:text-green-400">Opened</span>}
                      {skipped.has(m._id) && <span className="text-xs text-gray-400">Skipped</span>}
                      <button type="button" onClick={() => openChat(m)} className={ghostBtn} aria-label={`Open WhatsApp for ${m.name}`}>{done ? 'Open again' : 'Open'}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <p className="text-xs text-gray-500 dark:text-gray-400">
          {bulkReady
            ? <>Want these sent automatically? <Link to="/whatsapp" className="font-medium text-accent-strong hover:underline dark:text-blue-400" onClick={onClose}>Send through your WhatsApp Business account</Link>.</>
            : 'Want these sent automatically, to everyone at once? Your gym can connect its own WhatsApp Business account (ask your platform administrator to switch it on).'}
        </p>
        <div className="flex justify-end"><button type="button" onClick={onClose} className={ghostBtn}>Close</button></div>
      </div>
    </Modal>
  );
}
