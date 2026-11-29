import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { branchesAPI, whatsappAPI } from '../../services/api';
import { fieldClass, primaryBtn, toolBtn } from '../../components/ListToolbar';
import WhatsAppCampaigns from '../../components/WhatsAppCampaigns';

// Bulk WhatsApp reminders through the gym's OWN WhatsApp Business account. The gym buys the WhatsApp number and API access from Meta (or
// a WhatsApp provider), connects it here, and pays Meta for the messages directly. FitzyClub stores the access token encrypted and sends
// each reminder with the gym's approved message template. The owner connects and chooses templates; a branch manager can send for their branch.

const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.';
const card = 'bg-white dark:bg-gray-800 dark:border dark:border-gray-700 p-4 rounded-2xl shadow space-y-3';
const h2 = 'text-base font-semibold text-gray-900 dark:text-gray-100';
const help = 'text-xs text-gray-500 dark:text-gray-400';

const SUGGESTED = {
  expiring: 'Hi {{1}}, this is {{2}}. Your membership ends on {{3}} ({{4}}). Reply here or visit the front desk to renew and keep your progress going. Thank you!',
  expired: 'Hi {{1}}, this is {{2}}. Your membership ended on {{3}}. Reply here or visit the front desk to renew and start training again. Thank you!',
};

function Copy({ text, label }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={`${toolBtn} text-xs`} onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {}); }}>
      {done ? 'Copied' : label || 'Copy'}
    </button>
  );
}

export default function WhatsApp() {
  const { user } = useAuth();
  const isOwner = user?.role === 'tenant-admin';
  const [cfg, setCfg] = useState(null);
  const [branches, setBranches] = useState([]);
  const [msg, setMsg] = useState({ type: '', text: '' });
  const say = (type, text) => setMsg({ type, text });
  const load = useCallback(() => whatsappAPI.status().then((r) => setCfg(r.data)).catch((e) => say('error', errorMessage(e))), []);
  useEffect(() => { load(); if (isOwner) branchesAPI.list().then((r) => setBranches(r.data)).catch(() => {}); }, [load, isOwner]);

  if (!cfg) return <div className="p-6 text-gray-500 dark:text-gray-400">{msg.text || 'Loading...'}</div>;

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold text-gray-900 dark:text-gray-100">WhatsApp reminders</h1>
        <p className={help}>Send renewal reminders to many members at once, from your gym's own WhatsApp Business number.</p>
      </div>
      {msg.text && <p role={msg.type === 'error' ? 'alert' : 'status'} className={`text-sm ${msg.type === 'error' ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>{msg.text}</p>}

      {isOwner && <Connect cfg={cfg} reload={load} say={say} />}
      {!isOwner && !cfg.connected && <div className={card}><p className="text-sm text-gray-600 dark:text-gray-300">Your gym owner has not connected a WhatsApp Business account yet.</p></div>}
      {cfg.connected && isOwner && <Templates cfg={cfg} reload={load} say={say} />}
      {cfg.connected && isOwner && <Consent cfg={cfg} reload={load} say={say} />}
      {cfg.connected && isOwner && <Limit cfg={cfg} reload={load} say={say} />}
      {cfg.connected && isOwner && <TestSend cfg={cfg} say={say} />}
      {cfg.connected && <Send cfg={cfg} branches={branches} isOwner={isOwner} say={say} />}
      {cfg.connected && <WhatsAppCampaigns cfg={cfg} branches={branches} isOwner={isOwner} say={say} />}
      {cfg.connected && <Log />}
      {cfg.connected && isOwner && <Webhook cfg={cfg} reload={load} say={say} />}
    </div>
  );
}

function Connect({ cfg, reload, say }) {
  const [form, setForm] = useState({ phoneNumberId: '', wabaId: '', accessToken: '', appSecret: '' });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await whatsappAPI.save({ phoneNumberId: form.phoneNumberId || undefined, wabaId: form.wabaId || undefined, accessToken: form.accessToken || undefined, appSecret: form.appSecret || undefined });
      setForm({ ...form, accessToken: '', appSecret: '' });
      say('ok', 'Connected. WhatsApp confirmed these details.');
      reload();
    } catch (err) { say('error', errorMessage(err)); } finally { setBusy(false); }
  };
  const check = async () => {
    setBusy(true);
    try { await whatsappAPI.check(); say('ok', 'Your WhatsApp connection is working.'); } catch (err) { say('error', errorMessage(err)); } finally { setBusy(false); reload(); }
  };
  const disconnect = async () => {
    if (!window.confirm('Disconnect WhatsApp? Your saved access token is deleted and no reminders can be sent until you connect again.')) return;
    await whatsappAPI.disconnect();
    say('ok', 'Disconnected. Your saved WhatsApp access was deleted.');
    reload();
  };
  return (
    <section className={card} aria-label="Connect WhatsApp">
      <h2 className={h2}>1. Connect your WhatsApp Business account</h2>
      {cfg.connected ? (
        <div className="text-sm text-gray-700 dark:text-gray-200 space-y-1">
          <p><span className="font-medium">{cfg.verifiedName || 'Connected'}</span> · {cfg.displayPhone} {cfg.quality && <span className={help}>(quality {cfg.quality.toLowerCase()})</span>}</p>
          {cfg.lastError && <p role="alert" className="text-red-600 dark:text-red-400">Last problem: {cfg.lastError} Paste a new access token below to reconnect.</p>}
          <p className={help}>
            {cfg.lastCheckedAt ? `Last checked ${new Date(cfg.lastCheckedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.` : 'Not checked yet.'}
            {' '}Use a <b>permanent</b> token: the one on Meta's quick-start page stops working after 24 hours.
          </p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={check} disabled={busy} className={toolBtn}>{busy ? 'Checking...' : 'Check connection'}</button>
            <button type="button" onClick={disconnect} className="text-red-600 dark:text-red-400 hover:underline text-sm">Disconnect</button>
          </div>
        </div>
      ) : (
        <div className={help}>
          <p className="mb-1">You buy and own the WhatsApp number. FitzyClub only sends your reminders through it. You will need:</p>
          <ol className="list-decimal ml-5 space-y-0.5">
            <li>A WhatsApp Business Platform (Cloud API) account from Meta, or from a provider that gives you its credentials, with a phone number.</li>
            <li>The <b>Phone number ID</b> and the <b>WhatsApp Business Account ID</b>, shown in Meta's WhatsApp setup (API setup) page.</li>
            <li>A permanent <b>access token</b> (a System User token with the whatsapp_business_messaging permission).</li>
          </ol>
          <p className="mt-1">Meta charges you directly for each message sent (a small amount per reminder; see Meta's current India rate card), plus any fee your WhatsApp provider charges.</p>
        </div>
      )}
      <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input className={fieldClass} aria-label="Phone number ID" placeholder={cfg.connected ? `Phone number ID (${cfg.phoneNumberId})` : 'Phone number ID'} inputMode="numeric" value={form.phoneNumberId} onChange={(e) => setForm({ ...form, phoneNumberId: e.target.value })} required={!cfg.connected} />
        <input className={fieldClass} aria-label="WhatsApp Business Account ID" placeholder={cfg.connected ? `Business Account ID (${cfg.wabaId || 'not set'})` : 'WhatsApp Business Account ID'} inputMode="numeric" value={form.wabaId} onChange={(e) => setForm({ ...form, wabaId: e.target.value })} />
        <input className={`${fieldClass} sm:col-span-2`} aria-label="Access token" type="password" autoComplete="off" placeholder={cfg.connected ? 'New access token (leave empty to keep the saved one)' : 'Access token'} value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} required={!cfg.connected} />
        <input className={`${fieldClass} sm:col-span-2`} aria-label="App secret" type="password" autoComplete="off" placeholder={cfg.hasAppSecret ? 'App secret saved (paste to replace)' : 'App secret (optional: lets us verify delivery updates really come from Meta)'} value={form.appSecret} onChange={(e) => setForm({ ...form, appSecret: e.target.value })} />
        <div className="sm:col-span-2"><button type="submit" disabled={busy} className={primaryBtn}>{busy ? 'Checking with WhatsApp...' : cfg.connected ? 'Save' : 'Connect'}</button></div>
      </form>
      <p className={help}>The token is stored encrypted and is never shown again, to anyone.</p>
    </section>
  );
}

function Templates({ cfg, reload, say }) {
  const [list, setList] = useState(null);
  const [draft, setDraft] = useState({ expiring: { ...cfg.templates.expiring }, expired: { ...cfg.templates.expired } });
  const [busy, setBusy] = useState(false);
  const fetchList = async () => { try { setList((await whatsappAPI.templates()).data.templates); } catch (e) { say('error', errorMessage(e)); } };
  const choose = (kind, name) => {
    const t = (list || []).find((x) => x.name === name);
    setDraft((d) => ({ ...d, [kind]: t ? { name: t.name, lang: t.lang, paramCount: t.paramCount } : { ...d[kind], name } }));
  };
  const save = async () => {
    setBusy(true);
    try { await whatsappAPI.save({ templates: draft }); say('ok', 'Templates saved.'); reload(); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const row = (kind, title) => (
    <div className="space-y-1">
      <label className="text-sm font-medium text-gray-800 dark:text-gray-100">{title}</label>
      {list ? (
        <select aria-label={`Template for ${title}`} className={`${fieldClass} w-full`} value={draft[kind].name || ''} onChange={(e) => choose(kind, e.target.value)}>
          <option value="">— choose a template —</option>
          {list.map((t) => <option key={`${t.name}-${t.lang}`} value={t.name}>{t.name} ({t.lang}, {t.paramCount} placeholder{t.paramCount === 1 ? '' : 's'})</option>)}
        </select>
      ) : (
        <input className={`${fieldClass} w-full`} aria-label={`Template name for ${title}`} placeholder="template_name" value={draft[kind].name || ''} onChange={(e) => choose(kind, e.target.value)} />
      )}
      <details className={help}>
        <summary className="cursor-pointer">Message to create in WhatsApp Manager</summary>
        <p className="mt-1">Category <b>Utility</b>. Text (the four placeholders are, in order: first name, gym name, end date, days left):</p>
        <p className="mt-1 rounded bg-gray-50 dark:bg-gray-900/40 p-2 text-gray-700 dark:text-gray-200">{SUGGESTED[kind]}</p>
        <Copy text={SUGGESTED[kind]} label="Copy this text" />
      </details>
    </div>
  );
  return (
    <section className={card} aria-label="Message templates">
      <h2 className={h2}>2. Choose your approved message templates</h2>
      <p className={help}>WhatsApp only lets a business start a conversation with a template that Meta has approved. Create these two in your WhatsApp Manager, wait for approval, then pick them here.</p>
      {cfg.wabaId ? <button type="button" onClick={fetchList} className={toolBtn}>{list ? 'Reload my approved templates' : 'Load my approved templates'}</button> : <p className={help}>Add your Business Account ID above to list your templates, or type their names.</p>}
      {row('expiring', 'Plan ending soon')}
      {row('expired', 'Plan already ended')}
      <button type="button" onClick={save} disabled={busy} className={primaryBtn}>{busy ? 'Saving...' : 'Save templates'}</button>
      {cfg.consentConfirmedAt && cfg.templates.expiring.name && <AutoRow kind="expiring" title="Plan ending soon" cfg={cfg} reload={reload} say={say} />}
      {cfg.consentConfirmedAt && cfg.templates.expired.name && <AutoRow kind="expired" title="Plan already ended" cfg={cfg} reload={reload} say={say} />}
    </section>
  );
}

function Consent({ cfg, reload, say }) {
  const toggle = async (checked) => {
    try { await whatsappAPI.save({ consentConfirmed: checked }); reload(); } catch (e) { say('error', errorMessage(e)); }
  };
  return (
    <section className={card} aria-label="Member consent">
      <h2 className={h2}>3. Members agreed to be messaged</h2>
      <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
        <input type="checkbox" className="mt-1" checked={!!cfg.consentConfirmedAt} onChange={(e) => toggle(e.target.checked)} />
        <span>
          I confirm the members I message agreed to receive WhatsApp messages from my gym (for example when they joined), and I will not message anyone who asks me to stop.
          {cfg.consentConfirmedAt && <span className={`${help} block`}>Confirmed on {new Date(cfg.consentConfirmedAt).toLocaleDateString('en-IN')}.</span>}
        </span>
      </label>
      <p className={help}>WhatsApp's rules require this. A member who replies STOP is left out automatically (when the delivery link below is set up), and you can also mark any member "Do not message on WhatsApp" when editing them. Nothing is sent until you confirm.</p>
    </section>
  );
}

function Limit({ cfg, reload, say }) {
  const [value, setValue] = useState(cfg.dailyLimitSetting ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (v) => {
    setBusy(true);
    try { await whatsappAPI.save({ dailyLimit: v === '' || v === null ? null : Number(v) }); say('ok', 'Daily limit saved.'); reload(); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <section className={card} aria-label="Daily limit">
      <h2 className={h2}>Daily limit</h2>
      <p className={help}>The most WhatsApp messages your gym will send in 24 hours, in total. This is how you control what you pay Meta. Today it is <b>{cfg.dailyLimit}</b>.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="number" min={1} max={cfg.maxDailyLimit} aria-label="Daily limit" className={`${fieldClass} w-28`} placeholder={String(cfg.maxDailyLimit)} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="button" disabled={busy} onClick={() => save(value)} className={toolBtn}>Save limit</button>
        {cfg.dailyLimitSetting && <button type="button" disabled={busy} onClick={() => { setValue(''); save(null); }} className="text-sm text-gray-500 dark:text-gray-400 hover:underline">Use the highest allowed ({cfg.maxDailyLimit})</button>}
      </div>
      <p className={help}>Highest allowed on this service: {cfg.maxDailyLimit} a day. WhatsApp itself also limits new accounts (about 250 people a day until your business is verified).</p>
    </section>
  );
}

function AutoRow({ kind, title, cfg, reload, say }) {
  const a = cfg.auto[kind];
  const [days, setDays] = useState(a.days);
  const [hour, setHour] = useState(a.hour);
  const [busy, setBusy] = useState(false);
  const save = async (patch) => {
    setBusy(true);
    try { await whatsappAPI.save({ auto: { [kind]: patch } }); reload(); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const label = kind === 'expiring' ? 'ending within' : 'ended in the last';
  return (
    <div className="rounded border border-gray-200 dark:border-gray-700 p-2 space-y-1 text-sm text-gray-700 dark:text-gray-200">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" disabled={busy} checked={a.enabled} onChange={(e) => save({ enabled: e.target.checked, hour, days })} />
        Send "{title}" automatically every day
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span>at</span>
        <select aria-label={`Hour for ${title}`} className={fieldClass} value={hour} onChange={(e) => { const h = Number(e.target.value); setHour(h); if (a.enabled) save({ hour: h }); }}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'am' : 'pm'}`}</option>)}
        </select>
        <span>India time, to members {label}</span>
        <input type="number" aria-label={`Days for ${title}`} min={1} max={kind === 'expiring' ? 30 : 90} className={`${fieldClass} w-16`} value={days} onChange={(e) => setDays(Number(e.target.value))} onBlur={() => days !== a.days && save({ days })} />
        <span>days</span>
      </div>
      {a.lastResult && <p className={help}>Last automatic send: {a.lastResult}</p>}
    </div>
  );
}

function TestSend({ cfg, say }) {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    try { await whatsappAPI.test({ kind: 'expiring', to }); say('ok', 'Test message sent. Check that phone.'); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <section className={card} aria-label="Send a test">
      <h2 className={h2}>4. Send yourself a test</h2>
      <div className="flex flex-wrap gap-2">
        <input className={`${fieldClass} w-48`} aria-label="Phone number for the test" placeholder="Your phone, 10 digits" inputMode="tel" value={to} onChange={(e) => setTo(e.target.value)} />
        <button type="button" disabled={busy || !to || !cfg.templates.expiring.name} onClick={test} className={toolBtn}>{busy ? 'Sending...' : 'Send test'}</button>
      </div>
      {!cfg.templates.expiring.name && <p className={help}>Choose the "Plan ending soon" template first.</p>}
    </section>
  );
}

function Send({ cfg, branches, isOwner, say }) {
  const [kind, setKind] = useState('expiring');
  const [days, setDays] = useState(7);
  const [branchId, setBranchId] = useState('');
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const body = { kind, days, ...(branchId ? { branchId } : {}) };
  const check = async () => {
    setBusy(true); setResult(null);
    try { setPlan((await whatsappAPI.preview(body)).data); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const go = async () => {
    if (!window.confirm(`Send this WhatsApp reminder to ${plan.willSend} member${plan.willSend === 1 ? '' : 's'} now? Meta charges your account for each message.`)) return;
    setBusy(true);
    try { setResult((await whatsappAPI.send(body)).data); setPlan(null); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const blocked = !cfg.ready ? (!cfg.consentConfirmedAt ? 'Confirm member consent first.' : 'Choose the "Plan ending soon" template first.') : '';

  return (
    <section className={card} aria-label="Send reminders">
      <h2 className={h2}>{isOwner ? '5. ' : ''}Send reminders</h2>
      <div className="flex flex-wrap gap-2 items-center">
        <select aria-label="Which reminder" className={fieldClass} value={kind} onChange={(e) => { setKind(e.target.value); setPlan(null); setResult(null); }}>
          <option value="expiring">Plan ending soon</option>
          <option value="expired">Plan already ended</option>
        </select>
        <select aria-label="Window in days" className={fieldClass} value={days} onChange={(e) => { setDays(Number(e.target.value)); setPlan(null); }}>
          {(kind === 'expiring' ? [3, 7, 15, 30] : [7, 30, 60, 90]).map((d) => <option key={d} value={d}>{kind === 'expiring' ? `ending within ${d} days` : `ended in the last ${d} days`}</option>)}
        </select>
        {isOwner && branches.length > 1 && (
          <select aria-label="Branch" className={fieldClass} value={branchId} onChange={(e) => { setBranchId(e.target.value); setPlan(null); }}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
          </select>
        )}
        <button type="button" disabled={busy || !!blocked} onClick={check} className={toolBtn}>{busy && !plan ? 'Checking...' : 'See who will get it'}</button>
      </div>
      {blocked && <p className={help}>{blocked}</p>}

      {plan && (
        <div className="rounded border border-gray-200 dark:border-gray-700 p-3 space-y-2 text-sm text-gray-800 dark:text-gray-100">
          <p><span className="font-semibold">{plan.willSend}</span> member{plan.willSend === 1 ? '' : 's'} will get this reminder{plan.total > plan.willSend ? ` (${plan.total - plan.willSend} more are over the ${plan.maxPerSend} per send limit: send again afterwards)` : ''}.</p>
          <p className={help}>Left out: {plan.skipped.optedOut} asked not to be messaged · {plan.skipped.noPhone} with no usable number · {plan.skipped.recentlySent} already reminded in the last 3 days.</p>
          {plan.people.length > 0 && <p className={help}>{plan.people.slice(0, 8).map((p) => p.name).join(', ')}{plan.people.length > 8 ? ' and more' : ''}</p>}
          <button type="button" disabled={busy || plan.willSend === 0} onClick={go} className={primaryBtn}>{busy ? 'Sending...' : `Send to ${plan.willSend}`}</button>
        </div>
      )}
      {result && (
        <div role="status" className="rounded border border-gray-200 dark:border-gray-700 p-3 text-sm text-gray-800 dark:text-gray-100 space-y-1">
          <p><span className="font-semibold text-green-700 dark:text-green-400">{result.sent} sent</span>{result.failed > 0 && <>, <span className="font-semibold text-red-600 dark:text-red-400">{result.failed} did not go</span></>}.</p>
          {result.stoppedReason && <p role="alert" className="text-red-600 dark:text-red-400">Stopped early: {result.stoppedReason}{result.notAttempted > 0 ? ` ${result.notAttempted} were not tried.` : ''}</p>}
          {result.notSentBecauseOfLimit > 0 && <p className={help}>{result.notSentBecauseOfLimit} more are waiting: send again.</p>}
          {result.results.slice(0, 5).map((r) => <p key={r.memberId} className={help}>{r.error}</p>)}
        </div>
      )}
      <p className={help}>At most {cfg.maxPerSend} messages per send and {cfg.dailyLimit} per day. The same reminder is not sent to the same person twice in 3 days.</p>
    </section>
  );
}

function Log() {
  const [rows, setRows] = useState(null);
  useEffect(() => { whatsappAPI.messages().then((r) => setRows(r.data)).catch(() => setRows([])); }, []);
  return (
    <section className={card} aria-label="Recent messages">
      <h2 className={h2}>Recent messages</h2>
      {rows === null ? <p className={help}>Loading...</p> : rows.length === 0 ? <p className={help}>Nothing sent yet.</p> : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-sm max-h-72 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="py-1.5 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-gray-800 dark:text-gray-100">{r.member?.name || 'Test message'} <span className={help}>· {r.campaign || r.kind}{r.auto ? ' (automatic)' : ''} · {new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></span>
              <span className={r.status === 'failed' ? 'text-red-600 dark:text-red-400' : r.status === 'read' || r.status === 'delivered' ? 'text-green-700 dark:text-green-400' : 'text-gray-500 dark:text-gray-400'} title={r.error || ''}>{r.status}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Webhook({ cfg }) {
  return (
    <section className={card} aria-label="Delivery updates">
      <h2 className={h2}>Delivery updates and STOP replies (optional)</h2>
      <p className={help}>In your Meta app, open WhatsApp &gt; Configuration &gt; Webhook, paste these two values and subscribe to <b>messages</b>. Then the log shows delivered and read, and a member who replies STOP is never messaged again.</p>
      <div className="space-y-1 text-sm">
        <div className="flex items-center gap-2"><span className="w-28 shrink-0 text-gray-500 dark:text-gray-400">Callback URL</span><code className="break-all text-xs">{cfg.webhook.url}</code><Copy text={cfg.webhook.url} /></div>
        <div className="flex items-center gap-2"><span className="w-28 shrink-0 text-gray-500 dark:text-gray-400">Verify token</span><code className="break-all text-xs">{cfg.webhook.verifyToken}</code><Copy text={cfg.webhook.verifyToken} /></div>
      </div>
    </section>
  );
}
