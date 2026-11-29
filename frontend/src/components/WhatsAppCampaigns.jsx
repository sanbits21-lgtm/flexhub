import { useCallback, useEffect, useMemo, useState } from 'react';
import { whatsappAPI } from '../services/api';
import { fieldClass, primaryBtn, toolBtn } from './ListToolbar';

// The gym's own WhatsApp campaigns: pick who it goes to, one of the gym's approved templates, what fills each blank in the template, and
// (if wanted) a time of day to send it automatically. Promotional campaigns go only to members who agreed to them.

const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.';
const card = 'bg-white dark:bg-gray-800 dark:border dark:border-gray-700 p-4 rounded-2xl shadow space-y-3';
const help = 'text-xs text-gray-500 dark:text-gray-400';

const AUDIENCES = [
  { kind: 'birthday', label: 'Members with a birthday today', days: null, hint: 'Uses the date of birth saved for the member.' },
  { kind: 'new_member', label: 'New members', days: { label: 'joined in the last', min: 1, max: 30, def: 3 }, hint: 'A welcome message. Each member gets it once.' },
  { kind: 'pending_payment', label: 'Members with a payment pending', days: null, hint: 'Use "Amount due" to put the total owed in the message.' },
  { kind: 'inactive', label: 'Members who have stopped coming', days: { label: 'no visit for', min: 7, max: 180, def: 30 }, hint: 'Needs check-ins to be recorded (attendance).' },
  { kind: 'expiring', label: 'Plan ending soon', days: { label: 'ending within', min: 1, max: 30, def: 7 }, hint: '' },
  { kind: 'expired', label: 'Plan already ended', days: { label: 'ended in the last', min: 1, max: 90, def: 30 }, hint: '' },
  { kind: 'all', label: 'Every member in good standing', days: null, hint: 'For announcements. Members whose plan has ended are not included.' },
];
const SOURCES = [
  ['firstName', "Member's first name"], ['fullName', "Member's full name"], ['gym', 'Gym name'], ['branch', 'Branch name'], ['plan', 'Plan name'],
  ['endDate', 'Plan end date'], ['daysLeft', 'Days left (for example "3 days left")'], ['amountDue', 'Amount due'], ['memberCode', 'Member code'], ['text', 'Your own text'],
];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'am' : 'pm'}`;
const audienceOf = (kind) => AUDIENCES.find((a) => a.kind === kind);
const blank = { name: '', type: 'utility', audience: { kind: 'birthday', days: null, branchId: '' }, template: { name: '', lang: 'en', paramCount: 0, category: '' }, params: [], resendAfterDays: '', auto: { enabled: false, hour: 9 } };

export default function WhatsAppCampaigns({ cfg, branches, isOwner, say }) {
  const [list, setList] = useState(null);
  const [templates, setTemplates] = useState(null);
  const [form, setForm] = useState(null); // the campaign being created or edited: { id?, ...fields }
  const [plan, setPlan] = useState(null); // { id, data }: who would get it
  const [result, setResult] = useState(null);
  const [testing, setTesting] = useState({ id: null, to: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => whatsappAPI.campaigns().then((r) => setList(r.data)).catch((e) => say('error', errorMessage(e))), [say]);
  useEffect(() => { load(); }, [load]);
  const loadTemplates = async () => { try { setTemplates((await whatsappAPI.templates()).data.templates); } catch (e) { say('error', errorMessage(e)); } };

  const chosenTemplate = useMemo(() => (templates || []).find((t) => t.name === form?.template.name && t.lang === form?.template.lang) || (templates || []).find((t) => t.name === form?.template.name), [templates, form]);
  const count = chosenTemplate ? chosenTemplate.paramCount : form?.template.paramCount || 0;

  const pickTemplate = (name) => {
    const t = (templates || []).find((x) => x.name === name);
    setForm((f) => ({
      ...f,
      template: t ? { name: t.name, lang: t.lang, paramCount: t.paramCount, category: t.category } : { ...f.template, name },
      type: t && String(t.category).toUpperCase() === 'MARKETING' ? 'marketing' : f.type,
      params: Array.from({ length: t ? t.paramCount : 0 }, (_, i) => f.params[i] || { source: ['firstName', 'gym', 'endDate', 'daysLeft'][i] || 'text', text: '' }),
    }));
  };
  const setParam = (i, patch) => setForm((f) => ({ ...f, params: f.params.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  const setAudience = (patch) => setForm((f) => ({ ...f, audience: { ...f.audience, ...patch } }));

  const edit = async (c) => {
    if (!templates) await loadTemplates();
    setForm({ ...c, resendAfterDays: c.resendAfterDays, audience: { ...c.audience, branchId: c.audience.branchId || '' } });
    setPlan(null); setResult(null);
  };
  const create = async () => { if (!templates) await loadTemplates(); setForm({ ...blank }); setPlan(null); setResult(null); };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = {
      name: form.name, type: form.type,
      audience: { kind: form.audience.kind, days: form.audience.days ? Number(form.audience.days) : undefined, branchId: form.audience.branchId || null },
      template: { name: form.template.name, lang: form.template.lang, paramCount: form.template.paramCount, category: form.template.category },
      params: form.params.slice(0, count).map((p) => ({ source: p.source, text: p.source === 'text' ? p.text : undefined })),
      resendAfterDays: form.resendAfterDays === '' ? undefined : Number(form.resendAfterDays),
      auto: { enabled: !!form.auto.enabled, hour: Number(form.auto.hour) },
    };
    try {
      if (form.id) await whatsappAPI.updateCampaign(form.id, body); else await whatsappAPI.createCampaign(body);
      setForm(null); say('ok', 'Campaign saved.'); load();
    } catch (err) { say('error', errorMessage(err)); } finally { setBusy(false); }
  };
  const remove = async (c) => {
    if (!window.confirm(`Delete the campaign "${c.name}"? Messages already sent stay in the log.`)) return;
    await whatsappAPI.deleteCampaign(c.id); load();
  };
  const see = async (c) => {
    setBusy(true); setResult(null);
    try { setPlan({ id: c.id, name: c.name, data: (await whatsappAPI.previewCampaign(c.id)).data }); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const go = async () => {
    if (!window.confirm(`Send "${plan.name}" to ${plan.data.willSend} member${plan.data.willSend === 1 ? '' : 's'} now? Meta charges your account for each message.`)) return;
    setBusy(true);
    try { setResult({ id: plan.id, ...(await whatsappAPI.sendCampaign(plan.id)).data }); setPlan(null); load(); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const test = async (c) => {
    setBusy(true);
    try { await whatsappAPI.testCampaign(c.id, { to: testing.to }); say('ok', 'Test message sent. Check that phone.'); setTesting({ id: null, to: '' }); } catch (e) { say('error', errorMessage(e)); } finally { setBusy(false); }
  };

  const ready = cfg.consentConfirmedAt;
  const aud = form ? audienceOf(form.audience.kind) : null;

  return (
    <section className={card} aria-label="Campaigns">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">Your campaigns</h2>
        {isOwner && !form && <button type="button" onClick={create} disabled={!ready} className={toolBtn}>+ New campaign</button>}
      </div>
      <p className={help}>
        Birthday wishes, a welcome message, payment reminders, offers: you choose who gets each one and which approved template it uses.
        Offers and wishes go only to members who agreed to receive them (they agree in their app, or you record it when editing the member).
        {!ready && ' Confirm member consent above first.'}
      </p>

      {form && isOwner && (
        <form onSubmit={save} className="space-y-3 rounded border border-gray-200 dark:border-gray-700 p-3">
          <input className={`${fieldClass} w-full`} aria-label="Campaign name" placeholder="Campaign name, for example Birthday wishes" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={60} />

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-800 dark:text-gray-100">Who gets it</label>
            <div className="flex flex-wrap gap-2 items-center">
              <select aria-label="Who gets it" className={fieldClass} value={form.audience.kind} onChange={(e) => setAudience({ kind: e.target.value, days: audienceOf(e.target.value).days ? audienceOf(e.target.value).days.def : null })}>
                {AUDIENCES.map((a) => <option key={a.kind} value={a.kind}>{a.label}</option>)}
              </select>
              {aud.days && (
                <label className="text-sm text-gray-700 dark:text-gray-200 flex items-center gap-1">
                  {aud.days.label}
                  <input type="number" aria-label="Days" min={aud.days.min} max={aud.days.max} className={`${fieldClass} w-20`} value={form.audience.days ?? aud.days.def} onChange={(e) => setAudience({ days: e.target.value })} /> days
                </label>
              )}
              {branches.length > 1 && (
                <select aria-label="Branch" className={fieldClass} value={form.audience.branchId} onChange={(e) => setAudience({ branchId: e.target.value })}>
                  <option value="">All branches</option>
                  {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
                </select>
              )}
            </div>
            {aud.hint && <p className={help}>{aud.hint}</p>}
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-800 dark:text-gray-100">Which approved template</label>
            {templates ? (
              <select aria-label="Template" className={`${fieldClass} w-full`} value={form.template.name} onChange={(e) => pickTemplate(e.target.value)} required>
                <option value="">— choose a template —</option>
                {templates.map((t) => <option key={`${t.name}-${t.lang}`} value={t.name}>{t.name} ({t.category.toLowerCase()}, {t.lang})</option>)}
              </select>
            ) : <button type="button" className={toolBtn} onClick={loadTemplates}>Load my approved templates</button>}
            {chosenTemplate && <p className="text-xs rounded bg-gray-50 dark:bg-gray-900/40 p-2 text-gray-700 dark:text-gray-200">{chosenTemplate.text}</p>}
            {form.type === 'marketing' && <p className={help}>This is a promotional message: only members who agreed to offers will get it.</p>}
          </div>

          {count > 0 && (
            <div className="space-y-1">
              <label className="text-sm font-medium text-gray-800 dark:text-gray-100">What goes in each blank</label>
              {Array.from({ length: count }, (_, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <span className="w-12 text-sm text-gray-500 dark:text-gray-400">{`{{${i + 1}}}`}</span>
                  <select aria-label={`Value for blank ${i + 1}`} className={fieldClass} value={form.params[i]?.source || 'firstName'} onChange={(e) => setParam(i, { source: e.target.value })}>
                    {SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  {form.params[i]?.source === 'text' && <input className={fieldClass} aria-label={`Your own text for blank ${i + 1}`} maxLength={60} placeholder="Type the words" value={form.params[i]?.text || ''} onChange={(e) => setParam(i, { text: e.target.value })} />}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-sm text-gray-700 dark:text-gray-200">
            <label className="flex items-center gap-1">Do not send the same member again within
              <input type="number" aria-label="Do not send again within days" min={1} max={3650} className={`${fieldClass} w-20`} placeholder="auto" value={form.resendAfterDays} onChange={(e) => setForm({ ...form, resendAfterDays: e.target.value })} /> days
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-sm text-gray-700 dark:text-gray-200">
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.auto.enabled} onChange={(e) => setForm({ ...form, auto: { ...form.auto, enabled: e.target.checked } })} /> Send automatically every day at</label>
            <select aria-label="Hour to send" className={fieldClass} value={form.auto.hour} onChange={(e) => setForm({ ...form, auto: { ...form.auto, hour: Number(e.target.value) } })}>
              {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
            <span className={help}>India time. Staff do not have to press anything.</span>
          </div>

          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={primaryBtn}>{busy ? 'Saving...' : 'Save campaign'}</button>
            <button type="button" onClick={() => setForm(null)} className={toolBtn}>Cancel</button>
          </div>
        </form>
      )}

      {list === null ? <p className={help}>Loading...</p> : list.length === 0 && !form ? <p className={help}>No campaigns yet.{isOwner && ' Tap "New campaign" to make one.'}</p> : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {list.map((c) => (
            <li key={c.id} className="py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">{c.name} {!c.isActive && <span className={help}>(off)</span>}</div>
                  <div className={help}>
                    {audienceOf(c.audience.kind)?.label}{c.audience.days ? ` (${c.audience.days} days)` : ''} · template {c.template.name} · {c.type === 'marketing' ? 'promotional' : 'service message'}
                    {c.auto.enabled && ` · daily at ${hourLabel(c.auto.hour)}`}
                  </div>
                  {c.auto.lastResult && <div className={help}>Last automatic send: {c.auto.lastResult}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy || !ready || !c.isActive} onClick={() => see(c)} className={toolBtn}>See who gets it</button>
                  {isOwner && <button type="button" onClick={() => setTesting(testing.id === c.id ? { id: null, to: '' } : { id: c.id, to: '' })} className={toolBtn}>Test</button>}
                  {isOwner && <button type="button" onClick={() => edit(c)} className={toolBtn}>Edit</button>}
                  {isOwner && <button type="button" onClick={() => remove(c)} className="text-sm text-red-600 dark:text-red-400 hover:underline">Delete</button>}
                </div>
              </div>
              {testing.id === c.id && (
                <div className="flex gap-2">
                  <input className={`${fieldClass} w-44`} aria-label="Phone number for the test" placeholder="Your phone, 10 digits" inputMode="tel" value={testing.to} onChange={(e) => setTesting({ id: c.id, to: e.target.value })} />
                  <button type="button" disabled={busy || !testing.to} onClick={() => test(c)} className={toolBtn}>Send test</button>
                </div>
              )}
              {plan?.id === c.id && (
                <div className="rounded border border-gray-200 dark:border-gray-700 p-3 space-y-2 text-sm text-gray-800 dark:text-gray-100">
                  <p><span className="font-semibold">{plan.data.willSend}</span> member{plan.data.willSend === 1 ? '' : 's'} will get this{plan.data.total > plan.data.willSend ? ` (${plan.data.total - plan.data.willSend} more are over the ${plan.data.maxPerSend} per send limit)` : ''}.</p>
                  <p className={help}>
                    Left out: {plan.data.skipped.optedOut} asked not to be messaged · {plan.data.skipped.noPhone} with no usable number · {plan.data.skipped.recentlySent} already sent this recently
                    {plan.data.needsOptIn ? ` · ${plan.data.skipped.noMarketingOptIn} who have not agreed to offers` : ''}.
                  </p>
                  {plan.data.people.length > 0 && <p className={help}>{plan.data.people.slice(0, 8).map((p) => p.name).join(', ')}{plan.data.people.length > 8 ? ' and more' : ''}</p>}
                  <button type="button" disabled={busy || plan.data.willSend === 0} onClick={go} className={primaryBtn}>{busy ? 'Sending...' : `Send to ${plan.data.willSend}`}</button>
                </div>
              )}
              {result?.id === c.id && (
                <div role="status" className="rounded border border-gray-200 dark:border-gray-700 p-3 text-sm space-y-1">
                  <p><span className="font-semibold text-green-700 dark:text-green-400">{result.sent} sent</span>{result.failed > 0 && <>, <span className="font-semibold text-red-600 dark:text-red-400">{result.failed} did not go</span></>}.</p>
                  {result.stoppedReason && <p role="alert" className="text-red-600 dark:text-red-400">Stopped early: {result.stoppedReason}</p>}
                  {result.results.slice(0, 5).map((r) => <p key={r.memberId} className={help}>{r.error}</p>)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
