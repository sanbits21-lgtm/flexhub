const Member = require('../models/Member');
const Tenant = require('../models/Tenant');
const Branch = require('../models/Branch');
const MembershipPlan = require('../models/MembershipPlan');
const MemberPayment = require('../models/MemberPayment');
const Attendance = require('../models/Attendance');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const { decrypt } = require('./secretBox');
const wa = require('./whatsappCloud');

// Everything that decides WHO gets a WhatsApp message and actually sends it, with no web request in sight, so the same code serves a
// person pressing Send and the daily schedule. A "spec" describes one kind of send: either one of the two built-in renewal reminders or
// one of the gym's own campaigns (see models/WhatsAppCampaign.js).

const DAY = 86400000;
const CAP_PER_SEND = 300; // one send is limited so a slip cannot message the whole member list at once
const CONCURRENCY = 5;
const RECENT_DAYS = 3;

const serverDailyMax = () => Number(process.env.WHATSAPP_DAILY_CAP) || 1000;
/** What this gym may send in 24 hours: its own limit, never above the server's ceiling. */
const dailyLimitFor = (cfg) => Math.min(serverDailyMax(), Number(cfg?.dailyLimit) || serverDailyMax());

// How far each audience looks, and its default. (`days` means: ending within / ended in the last / joined in the last / quiet for.)
const RANGE = { expiring: [1, 30, 7], expired: [1, 90, 30], new_member: [1, 30, 3], inactive: [7, 180, 30] };
const clampDays = (kind, days) => {
  const r = RANGE[kind];
  if (!r) return null;
  const n = Math.round(Number(days));
  return Number.isFinite(n) && n >= 1 ? Math.min(r[1], Math.max(r[0], n)) : r[2];
};

const DEFAULT_PARAMS = [{ source: 'firstName' }, { source: 'gym' }, { source: 'endDate' }, { source: 'daysLeft' }];

const builtinSpec = (cfg, kind, days) => ({
  key: kind,
  label: kind === 'expiring' ? 'Plan ending soon' : 'Plan already ended',
  type: 'utility',
  audience: { kind, days: clampDays(kind, days ?? cfg.auto?.[kind]?.days) },
  template: { name: cfg.templates?.[kind]?.name || '', lang: cfg.templates?.[kind]?.lang || 'en', paramCount: cfg.templates?.[kind]?.paramCount ?? 4, category: '' },
  params: DEFAULT_PARAMS,
  resendAfterDays: RECENT_DAYS,
});

const campaignSpec = (c) => ({
  key: 'campaign',
  campaignId: c._id,
  label: c.name,
  type: c.type,
  audience: { kind: c.audience.kind, days: clampDays(c.audience.kind, c.audience.days), branchId: c.audience.branchId || null },
  template: { name: c.template.name, lang: c.template.lang || 'en', paramCount: c.template.paramCount ?? c.params.length, category: c.template.category || '' },
  params: c.params.map((p) => ({ source: p.source, text: p.text })),
  resendAfterDays: c.resendAfterDays || RECENT_DAYS,
});

/** A marketing message needs each member's own agreement. WhatsApp's own category decides, whatever the gym called it. */
const isMarketing = (spec) => spec.type === 'marketing' || String(spec.template?.category || '').toUpperCase() === 'MARKETING';

// ---------- values that fill the template ----------

// WhatsApp refuses a value with line breaks, tabs or a run of spaces, and an empty one. A name typed any old way must still go out.
const cleanParam = (v) => {
  const t = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 60);
  return t || '-';
};

const dateLabel = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const valueFor = (p, m, ctx) => {
  switch (p.source) {
    case 'firstName': return cleanParam(String(m.name || '').trim().split(/\s+/)[0] || 'there');
    case 'fullName': return cleanParam(m.name);
    case 'gym': return cleanParam(ctx.gym);
    case 'branch': return cleanParam(ctx.branchName(m.branchId));
    case 'endDate': return m.membershipEnd ? dateLabel(m.membershipEnd) : '-';
    case 'daysLeft': {
      if (!m.membershipEnd) return '-';
      const end = new Date(m.membershipEnd);
      if (end < ctx.now) return 'ended';
      const left = Math.ceil((end - ctx.now) / DAY);
      return left <= 0 ? 'today' : `${left} day${left === 1 ? '' : 's'} left`;
    }
    case 'plan': return cleanParam(ctx.planName(m.membershipPlanId));
    case 'amountDue': { const a = ctx.amountDue(m._id); return a ? `Rs ${Number(a).toLocaleString('en-IN')}` : '-'; }
    case 'memberCode': return cleanParam(m.memberCode);
    case 'text': return cleanParam(p.text);
    default: return '-';
  }
};

const paramsFor = (spec, member, ctx) => spec.params.map((p) => valueFor(p, member, ctx)).slice(0, spec.template.paramCount ?? spec.params.length);

// ---------- who ----------

// India time, because the gyms are there: "today" for a birthday or a morning send means the day on an Indian clock.
const IST = 5.5 * 3600e3;
const istParts = (now = new Date()) => {
  const d = new Date(now.getTime() + IST);
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), date: d.toISOString().slice(0, 10) };
};

const gather = async ({ tenantId, branchId, spec, daysOverride, memberIds, force }) => {
  const now = new Date();
  const kind = spec.audience.kind;
  const days = clampDays(kind, daysOverride ?? spec.audience.days);
  const scopeBranch = branchId || spec.audience.branchId || null;
  // A campaign made for one branch, run by someone who can only reach a different branch, reaches nobody (the two must agree).
  if (branchId && spec.audience.branchId && String(branchId) !== String(spec.audience.branchId)) {
    return { recipients: [], skipped: { optedOut: 0, noPhone: 0, recentlySent: 0, noMarketingOptIn: 0 }, days, now, extras: { amounts: new Map() }, marketing: isMarketing(spec) };
  }
  const base = { tenantId, isActive: true };
  if (scopeBranch) base.branchId = scopeBranch;

  const extras = { amounts: new Map() };
  let query;
  let postFilter = null;
  if (kind === 'expiring') query = { ...base, membershipEnd: { $gte: now, $lte: new Date(now.getTime() + days * DAY) }, membershipStatus: 'active' };
  else if (kind === 'expired') query = { ...base, membershipEnd: { $lt: now, $gte: new Date(now.getTime() - days * DAY) }, membershipStatus: { $in: ['active', 'expired'] } };
  else if (kind === 'birthday') {
    const t = istParts(now);
    query = { ...base, membershipStatus: { $ne: 'cancelled' }, dob: { $ne: null }, $expr: { $and: [{ $eq: [{ $month: '$dob' }, t.month] }, { $eq: [{ $dayOfMonth: '$dob' }, t.day] }] } };
  } else if (kind === 'new_member') query = { ...base, membershipStatus: { $ne: 'cancelled' }, createdAt: { $gte: new Date(now.getTime() - days * DAY) } };
  else if (kind === 'pending_payment') {
    const match = { tenantId, status: 'pending' };
    if (scopeBranch) match.branchId = scopeBranch;
    const rows = await MemberPayment.aggregate([{ $match: match }, { $group: { _id: '$memberId', amount: { $sum: '$amount' } } }]);
    rows.forEach((r) => extras.amounts.set(String(r._id), r.amount));
    query = { ...base, _id: { $in: rows.map((r) => r._id) } };
  } else if (kind === 'inactive') {
    // Members in good standing who have not been in for N days (or ever, if they joined more than N days ago). Needs attendance to be recorded.
    query = { ...base, membershipStatus: 'active', membershipEnd: { $gte: now }, createdAt: { $lte: new Date(now.getTime() - days * DAY) } };
    postFilter = async (list) => {
      if (!list.length) return list;
      const recent = await Attendance.distinct('memberId', { tenantId, memberId: { $in: list.map((m) => m._id) }, checkInAt: { $gte: new Date(now.getTime() - days * DAY) } });
      const seen = new Set(recent.map(String));
      return list.filter((m) => !seen.has(String(m._id)));
    };
  } else query = { ...base, membershipStatus: 'active', $or: [{ membershipEnd: { $gte: now } }, { membershipEnd: null }] }; // 'all': everyone in good standing

  if (Array.isArray(memberIds) && memberIds.length) query._id = query._id ? { $in: (query._id.$in || []).filter((id) => memberIds.map(String).includes(String(id))) } : { $in: memberIds.slice(0, 2000) };

  let candidates = await Member.find(query)
    .select('name phone branchId membershipEnd membershipPlanId memberCode whatsappOptOut whatsappMarketingOptIn')
    .sort({ membershipEnd: 1, name: 1 }).limit(2000).lean();
  if (postFilter) candidates = await postFilter(candidates);

  // Not sent the same message again within the gym's window (a failed one does not count: it is tried again).
  const recentFilter = {
    tenantId, status: { $ne: 'failed' }, memberId: { $in: candidates.map((m) => m._id) },
    createdAt: { $gte: new Date(now.getTime() - (spec.resendAfterDays || RECENT_DAYS) * DAY) },
    ...(spec.campaignId ? { kind: 'campaign', campaignId: spec.campaignId } : { kind: spec.key }),
  };
  const recent = candidates.length && !force ? new Set((await WhatsAppMessage.find(recentFilter).select('memberId').lean()).map((r) => String(r.memberId))) : new Set();

  const marketing = isMarketing(spec);
  const skipped = { optedOut: 0, noPhone: 0, recentlySent: 0, noMarketingOptIn: 0 };
  const recipients = [];
  for (const m of candidates) {
    if (m.whatsappOptOut) skipped.optedOut += 1;
    else if (!wa.waNumber(m.phone)) skipped.noPhone += 1;
    else if (marketing && !m.whatsappMarketingOptIn) skipped.noMarketingOptIn += 1;
    else if (recent.has(String(m._id))) skipped.recentlySent += 1;
    else recipients.push(m);
  }
  return { recipients, skipped, days, now, extras, marketing };
};

const contextFor = async (tenantId, now, extras) => {
  const [tenant, plans, branches] = await Promise.all([
    Tenant.findById(tenantId).select('name').lean(),
    MembershipPlan.find({ tenantId }).select('name').lean(),
    Branch.find({ tenantId }).select('name').lean(),
  ]);
  const planMap = new Map(plans.map((p) => [String(p._id), p.name]));
  const branchMap = new Map(branches.map((b) => [String(b._id), b.name]));
  return {
    gym: tenant?.name || 'your gym', now,
    planName: (id) => planMap.get(String(id)) || '-',
    branchName: (id) => branchMap.get(String(id)) || '-',
    amountDue: (id) => extras?.amounts?.get(String(id)) || 0,
  };
};

// ---------- sending ----------

const pool = async (items, size, fn) => {
  let next = 0;
  const run = async () => { while (next < items.length) { const i = next; next += 1; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
};

const logFields = (spec) => (spec.campaignId
  ? { kind: 'campaign', campaignId: spec.campaignId, campaignName: spec.label }
  : { kind: spec.key });

/**
 * Sends one spec to the members it applies to. Everything a send must check is here: the gym's confirmation, the template, a readable
 * token, the daily limit, and that only one send runs at a time for the gym.
 * Returns { status, body } so a web handler can answer with it and the scheduler can record it.
 */
const runSend = async ({ cfg, spec, tenantId, branchId = null, userId = null, auto = false, daysOverride, memberIds, force = false }) => {
  const stop = (status, message) => ({ status, body: { message } });
  if (!cfg) return stop(409, 'Connect your WhatsApp account first.');
  if (!cfg.consentConfirmedAt) return stop(409, 'Confirm that your members agreed to receive WhatsApp messages from your gym before sending.');
  const tpl = spec.template;
  if (!tpl?.name) return stop(409, `Choose the approved template for "${spec.label}" first.`);
  const token = decrypt(cfg.tokenEnc);
  if (!token) return stop(409, 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.');

  const limit = dailyLimitFor(cfg);
  const sentToday = await WhatsAppMessage.countDocuments({ tenantId, kind: { $ne: 'test' }, status: { $ne: 'failed' }, createdAt: { $gte: new Date(Date.now() - DAY) } });
  const room = limit - sentToday;
  if (room <= 0) return stop(429, `The daily limit of ${limit} WhatsApp messages is used up. Try again tomorrow, or raise the limit on the WhatsApp page.`);

  // One send at a time per gym: a double click, two staff, or the schedule meeting a person would otherwise message the same people
  // twice. The lock expires by itself if a send dies.
  const locked = await WhatsAppConfig.findOneAndUpdate(
    { _id: cfg._id, $or: [{ sendingUntil: null }, { sendingUntil: { $lt: new Date() } }] },
    { $set: { sendingUntil: new Date(Date.now() + 5 * 60000) } },
  );
  if (!locked) return { status: 409, body: { message: 'A send is already running for your gym. Wait for it to finish, then check the log.', locked: true } };

  try {
    const { recipients, skipped, now, extras, days } = await gather({ tenantId, branchId, spec, daysOverride, memberIds, force });
    const batch = recipients.slice(0, Math.min(CAP_PER_SEND, room));
    const ctx = await contextFor(tenantId, now, extras);

    const results = [];
    let stopped = false;
    let stoppedReason = '';
    let systemicFailures = 0;
    let authError = '';
    await pool(batch, CONCURRENCY, async (m) => {
      if (stopped) return; // not attempted: left for a later send, nothing is logged for it
      const to = wa.waNumber(m.phone);
      let status = 'sent'; let error = ''; let waMessageId = '';
      try {
        ({ messageId: waMessageId } = await wa.sendTemplate({ phoneNumberId: cfg.phoneNumberId, token, to, name: tpl.name, lang: tpl.lang, params: paramsFor(spec, m, ctx) }));
      } catch (err) {
        status = 'failed';
        error = String(err.message || 'Could not send').slice(0, 300);
        // A rejected token stops everything at once. Other gym-level problems (template, account, speed) stop it once they repeat, so one
        // broken template does not fail hundreds of messages. A single unreachable member (not on WhatsApp) never stops anyone else.
        if (err.authFailed) { stopped = true; stoppedReason = error; authError = error; }
        else if (err.systemic) {
          systemicFailures += 1;
          if (systemicFailures >= 3 && !stopped) { stopped = true; stoppedReason = error; }
        }
      }
      await WhatsAppMessage.create({
        tenantId, branchId: m.branchId, memberId: m._id, ...logFields(spec), auto, template: tpl.name, phoneLast4: String(to).slice(-4), waMessageId, status, error, sentBy: userId,
      });
      results.push({ memberId: m._id, ok: status === 'sent', error });
    });
    if (authError) await WhatsAppConfig.updateOne({ _id: cfg._id }, { $set: { lastError: authError } });
    else if (stopped) await WhatsAppConfig.updateOne({ _id: cfg._id, lastError: '' }, { $set: { lastError: stoppedReason } });

    const sent = results.filter((r) => r.ok).length;
    return {
      status: 200,
      summary: { kind: spec.key, label: spec.label, sent, failed: results.length - sent, stopped },
      body: {
        sent, failed: results.length - sent, skipped, window: days, notSentBecauseOfLimit: Math.max(0, recipients.length - batch.length),
        notAttempted: batch.length - results.length, stoppedReason: stopped ? stoppedReason : '',
        results: results.filter((r) => !r.ok).slice(0, 50),
      },
    };
  } finally {
    await WhatsAppConfig.updateOne({ _id: cfg._id }, { $set: { sendingUntil: null } });
  }
};

module.exports = {
  CAP_PER_SEND, RECENT_DAYS, RANGE, serverDailyMax, dailyLimitFor, clampDays, builtinSpec, campaignSpec, isMarketing,
  cleanParam, valueFor, paramsFor, istParts, gather, contextFor, runSend, DEFAULT_PARAMS,
};
