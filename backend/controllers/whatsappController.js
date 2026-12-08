const crypto = require('crypto');
const mongoose = require('mongoose');
const Member = require('../models/Member');
const Tenant = require('../models/Tenant');
const Branch = require('../models/Branch');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const WhatsAppCampaign = require('../models/WhatsAppCampaign');
const { resolveFeatures } = require('../utils/features');
const { encrypt, decrypt } = require('../utils/secretBox');
const { logAudit } = require('../utils/audit');
const wa = require('../utils/whatsappCloud');
const engine = require('../utils/whatsappEngine');

// WhatsApp through the GYM'S OWN WhatsApp Business (Cloud API) account (features:whatsappBulk, off until switched on).
// The gym buys and owns the number, connects it here, and approves its own message templates with Meta; FitzyClub keeps the
// credentials encrypted and sends on the gym's behalf. Two renewal reminders are built in; everything else is a campaign the gym
// configures (see models/WhatsAppCampaign.js). Members who opted out, have no usable number, or were messaged recently are never sent to,
// and promotional messages go only to members who agreed to them. The sending itself is in utils/whatsappEngine.js.

const KINDS = ['expiring', 'expired'];
const origin = () => String(process.env.PUBLIC_URL || '').replace(/\/$/, '');
const hookUrl = (cfg) => `${origin() || ''}/api/whatsapp/hook/${cfg.hookId}`;

const publicAuto = (a, kind) => ({ enabled: !!a?.enabled, hour: a?.hour ?? 9, days: a?.days ?? engine.RANGE[kind][2], lastRunAt: a?.lastRunAt || null, lastResult: a?.lastResult || '' });

// What a gym owner is shown. The access token and app secret are never included, only whether they are set.
const publicConfig = (cfg, { owner = true } = {}) => {
  if (!cfg) return { connected: false };
  return {
    connected: true,
    phoneNumberId: cfg.phoneNumberId,
    wabaId: cfg.wabaId,
    displayPhone: cfg.displayPhone,
    verifiedName: cfg.verifiedName,
    quality: cfg.quality,
    hasAppSecret: !!cfg.appSecretEnc,
    templates: { expiring: cfg.templates?.expiring || {}, expired: cfg.templates?.expired || {} },
    auto: { expiring: publicAuto(cfg.auto?.expiring, 'expiring'), expired: publicAuto(cfg.auto?.expired, 'expired') },
    consentConfirmedAt: cfg.consentConfirmedAt,
    ready: !!(cfg.consentConfirmedAt && cfg.templates?.expiring?.name),
    // the setup token is for the owner only: a branch manager sends reminders but does not set up the connection
    webhook: owner ? { url: hookUrl(cfg), verifyToken: cfg.verifyToken } : null,
    lastError: cfg.lastError || '',
    lastCheckedAt: cfg.lastCheckedAt,
    connectedAt: cfg.connectedAt,
    dailyLimit: engine.dailyLimitFor(cfg),
    dailyLimitSetting: cfg.dailyLimit || null,
    maxDailyLimit: engine.serverDailyMax(),
    maxPerSend: engine.CAP_PER_SEND,
  };
};

const getCfg = (tenantId) => WhatsAppConfig.findOne({ tenantId });
const fail = (res, err) => {
  if (err instanceof wa.WaError) return res.status(err.authFailed ? 400 : 502).json({ message: err.message, code: 'whatsapp' });
  throw err;
};
const asText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const tokenOrStop = (cfg, res) => {
  const token = decrypt(cfg.tokenEnc);
  if (!token) res.status(409).json({ message: 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.' });
  return token;
};

// ---------- connection ----------

exports.getConfig = async (req, res) => {
  res.json(publicConfig(await getCfg(req.scope.tenantId), { owner: req.user.role === 'tenant-admin' }));
};

// "Check connection": asks WhatsApp again whether the saved token still works. Tokens from Meta's quick-start page expire after a day,
// so the owner needs a way to find out before a send day, not during it.
exports.check = async (req, res) => {
  const cfg = await getCfg(req.scope.tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  const token = decrypt(cfg.tokenEnc);
  if (!token) {
    cfg.lastError = 'The saved access could not be read. Paste the access token again to reconnect.';
    cfg.lastCheckedAt = new Date();
    await cfg.save();
    return res.status(409).json({ message: cfg.lastError });
  }
  try {
    const info = await wa.getPhoneInfo(cfg.phoneNumberId, token);
    Object.assign(cfg, { displayPhone: info.displayPhone, verifiedName: info.verifiedName, quality: info.quality, lastError: '', lastCheckedAt: new Date() });
    await cfg.save();
    return res.json(publicConfig(cfg));
  } catch (err) {
    if (!(err instanceof wa.WaError)) throw err;
    cfg.lastError = err.message.slice(0, 300);
    cfg.lastCheckedAt = new Date();
    await cfg.save();
    return res.status(400).json({ message: err.message, code: 'whatsapp' });
  }
};

// Connects (or updates) the gym's WhatsApp account. A new access token or phone number is checked with WhatsApp before anything
// is saved, so a typo is caught here and not on the first send. Fields left out keep their saved value.
exports.saveConfig = async (req, res) => {
  const b = req.body || {};
  const tenantId = req.scope.tenantId;
  let cfg = await getCfg(tenantId);

  const phoneNumberId = b.phoneNumberId !== undefined ? asText(b.phoneNumberId, 40) : cfg?.phoneNumberId;
  const accessToken = typeof b.accessToken === 'string' ? b.accessToken.trim() : '';
  if (!cfg && (!phoneNumberId || !accessToken)) return res.status(400).json({ message: 'Enter the Phone number ID and the access token from your WhatsApp Business account.' });
  if (phoneNumberId && !/^\d{5,30}$/.test(phoneNumberId)) return res.status(400).json({ message: 'The Phone number ID is a long number (digits only). Copy it from Meta\'s WhatsApp setup page.' });
  if (b.wabaId !== undefined && b.wabaId !== '' && !/^\d{5,30}$/.test(String(b.wabaId).trim())) return res.status(400).json({ message: 'The WhatsApp Business Account ID is a long number (digits only).' });

  // The gym's own daily limit (what it is willing to pay Meta for), never above the server's ceiling. null = back to the ceiling.
  if (b.dailyLimit !== undefined && b.dailyLimit !== null) {
    const n = Number(b.dailyLimit);
    if (!Number.isInteger(n) || n < 1 || n > engine.serverDailyMax()) return res.status(400).json({ message: `The daily limit must be a whole number from 1 to ${engine.serverDailyMax()}.` });
  }
  // The automatic daily send of a built-in reminder: a valid hour and window, and only once the reminder could really be sent.
  for (const kind of KINDS) {
    const a = b.auto?.[kind];
    if (!a) continue;
    if (a.hour !== undefined && !(Number.isInteger(a.hour) && a.hour >= 0 && a.hour <= 23)) return res.status(400).json({ message: 'The time to send is an hour from 0 to 23.' });
    const [lo, hi] = engine.RANGE[kind];
    if (a.days !== undefined && !(Number.isInteger(a.days) && a.days >= lo && a.days <= hi)) return res.status(400).json({ message: `The number of days must be from ${lo} to ${hi}.` });
    if (a.enabled !== undefined && typeof a.enabled !== 'boolean') return res.status(400).json({ message: 'enabled must be true or false.' });
  }

  const changedLogin = !cfg || !!accessToken || phoneNumberId !== cfg.phoneNumberId;
  let info = null;
  if (changedLogin) {
    const token = accessToken || decrypt(cfg?.tokenEnc);
    if (!token) return res.status(400).json({ message: 'Paste the access token again to reconnect.' });
    try { info = await wa.getPhoneInfo(phoneNumberId, token); } catch (err) { return fail(res, err); }
  }

  if (!cfg) {
    cfg = new WhatsAppConfig({
      tenantId, phoneNumberId, tokenEnc: encrypt(accessToken),
      hookId: crypto.randomBytes(16).toString('hex'), verifyToken: crypto.randomBytes(16).toString('hex'),
    });
  } else if (changedLogin) {
    cfg.phoneNumberId = phoneNumberId;
    if (accessToken) cfg.tokenEnc = encrypt(accessToken);
  }
  if (info) { cfg.displayPhone = info.displayPhone; cfg.verifiedName = info.verifiedName; cfg.quality = info.quality; cfg.lastError = ''; cfg.lastCheckedAt = new Date(); }
  if (b.wabaId !== undefined) cfg.wabaId = String(b.wabaId).trim();
  if (typeof b.appSecret === 'string' && b.appSecret.trim()) cfg.appSecretEnc = encrypt(b.appSecret.trim());
  if (b.appSecret === null) cfg.appSecretEnc = '';
  if (b.dailyLimit !== undefined) cfg.dailyLimit = b.dailyLimit === null ? null : Number(b.dailyLimit);

  for (const kind of KINDS) {
    const t = b.templates?.[kind];
    if (!t) continue;
    const name = asText(t.name, 100);
    if (name && !/^[a-z0-9_]{1,100}$/.test(name)) return res.status(400).json({ message: 'A template name uses lowercase letters, numbers and underscores only, exactly as it appears in WhatsApp Manager.' });
    const count = Number.isInteger(t.paramCount) ? Math.min(10, Math.max(0, t.paramCount)) : 4;
    cfg.templates[kind] = { name, lang: asText(t.lang, 12) || 'en', paramCount: count };
  }

  if (typeof b.consentConfirmed === 'boolean') {
    cfg.consentConfirmedAt = b.consentConfirmed ? (cfg.consentConfirmedAt || new Date()) : null;
    cfg.consentConfirmedBy = b.consentConfirmed ? req.user._id : null;
  }
  for (const kind of KINDS) {
    const a = b.auto?.[kind];
    if (!a) continue;
    const cur = cfg.auto[kind];
    if (typeof a.enabled === 'boolean') {
      if (a.enabled && !(cfg.consentConfirmedAt && cfg.templates[kind]?.name)) return res.status(400).json({ message: 'Confirm member consent and choose this reminder\'s template before turning on the daily send.' });
      cur.enabled = a.enabled;
    }
    if (a.hour !== undefined) cur.hour = a.hour;
    if (a.days !== undefined) cur.days = a.days;
  }
  // Turning consent off or removing a template ends any daily send that depended on it.
  for (const kind of KINDS) {
    if (cfg.auto[kind].enabled && !(cfg.consentConfirmedAt && cfg.templates[kind]?.name)) cfg.auto[kind].enabled = false;
  }
  if (!cfg.consentConfirmedAt) await WhatsAppCampaign.updateMany({ tenantId }, { $set: { 'auto.enabled': false } });
  await cfg.save();
  logAudit(req, 'WHATSAPP_CONFIG_SAVED', { type: 'Tenant', id: tenantId, metadata: { reconnected: changedLogin, consent: !!cfg.consentConfirmedAt, dailyLimit: cfg.dailyLimit || null } });
  return res.json(publicConfig(cfg));
};

exports.disconnect = async (req, res) => {
  await WhatsAppConfig.deleteOne({ tenantId: req.scope.tenantId });
  // No connection, so nothing can be sent: every campaign's daily send stops with it (the campaigns themselves are kept).
  await WhatsAppCampaign.updateMany({ tenantId: req.scope.tenantId }, { $set: { 'auto.enabled': false } });
  logAudit(req, 'WHATSAPP_DISCONNECTED', { type: 'Tenant', id: req.scope.tenantId });
  res.json(publicConfig(null));
};

// The templates the gym has already had approved, so it can pick them instead of typing names.
exports.templates = async (req, res) => {
  const cfg = await getCfg(req.scope.tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  if (!cfg.wabaId) return res.status(400).json({ message: 'Add your WhatsApp Business Account ID to list your templates.' });
  const token = tokenOrStop(cfg, res);
  if (!token) return undefined;
  try { return res.json({ templates: await wa.listTemplates(cfg.wabaId, token) }); } catch (err) { return fail(res, err); }
};

// ---------- the two built-in renewal reminders ----------

const builtinKind = (req, res) => {
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : null;
  if (!kind) res.status(400).json({ message: 'kind must be "expiring" or "expired".' });
  return kind;
};

const previewBody = (g, spec) => ({
  kind: spec.key, days: g.days, willSend: Math.min(g.recipients.length, engine.CAP_PER_SEND), total: g.recipients.length, skipped: g.skipped,
  people: g.recipients.slice(0, 50).map((m) => ({ id: m._id, name: m.name, endsOn: m.membershipEnd })),
  maxPerSend: engine.CAP_PER_SEND, needsOptIn: g.marketing,
});

const NO_CFG = { templates: {}, auto: {} };

exports.preview = async (req, res) => {
  const kind = builtinKind(req, res);
  if (!kind) return undefined;
  const cfg = await getCfg(req.scope.tenantId);
  const spec = engine.builtinSpec(cfg || NO_CFG, kind, req.body.days);
  const g = await engine.gather({ tenantId: req.scope.tenantId, branchId: req.scope.branchId || req.body.branchId || null, spec, daysOverride: req.body.days, force: !!req.body.force });
  return res.json(previewBody(g, spec));
};

exports.send = async (req, res) => {
  const kind = builtinKind(req, res);
  if (!kind) return undefined;
  const cfg = await getCfg(req.scope.tenantId);
  const spec = engine.builtinSpec(cfg || NO_CFG, kind, req.body.days);
  const out = await engine.runSend({
    cfg, spec, tenantId: req.scope.tenantId, branchId: req.scope.branchId || req.body.branchId || null, userId: req.user._id,
    daysOverride: req.body.days, memberIds: req.body.memberIds, force: !!req.body.force,
  });
  if (out.status === 200) logAudit(req, 'WHATSAPP_BULK_SEND', { type: 'Tenant', id: req.scope.tenantId, metadata: { kind, sent: out.body.sent, failed: out.body.failed, stopped: out.summary.stopped } });
  return res.status(out.status).json(out.body);
};

// One message to a number the owner types, to see that the connection and template really work, before sending to members.
const sendTest = async (req, res, spec, extra = {}) => {
  const tenantId = req.scope.tenantId;
  const cfg = await getCfg(tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  if (!spec.template?.name) return res.status(409).json({ message: `Choose the approved template for "${spec.label}" first.` });
  const to = wa.waNumber(req.body?.to);
  if (!to) return res.status(400).json({ message: 'Enter a phone number WhatsApp can use, with 10 digits.' });
  const token = tokenOrStop(cfg, res);
  if (!token) return undefined;
  const now = new Date();
  const sample = { _id: new mongoose.Types.ObjectId(), name: 'Test Member', memberCode: 'TEST0001', membershipEnd: new Date(Date.now() + 3 * 86400000), branchId: null, membershipPlanId: null };
  const ctx = await engine.contextFor(tenantId, now, null);
  let status = 'sent'; let error = ''; let waMessageId = '';
  try {
    ({ messageId: waMessageId } = await wa.sendTemplate({ phoneNumberId: cfg.phoneNumberId, token, to, name: spec.template.name, lang: spec.template.lang, params: engine.paramsFor(spec, sample, ctx) }));
  } catch (err) {
    status = 'failed'; error = String(err.message).slice(0, 300);
  }
  await WhatsAppMessage.create({ tenantId, kind: 'test', ...extra, template: spec.template.name, phoneLast4: to.slice(-4), waMessageId, status, error, sentBy: req.user._id });
  if (status === 'failed') return res.status(502).json({ message: error, code: 'whatsapp' });
  return res.json({ ok: true });
};

exports.test = async (req, res) => {
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : 'expiring';
  const cfg = await getCfg(req.scope.tenantId);
  return sendTest(req, res, engine.builtinSpec(cfg || NO_CFG, kind));
};

exports.messages = async (req, res) => {
  const filter = { tenantId: req.scope.tenantId };
  if (req.scope.branchId) filter.$or = [{ branchId: req.scope.branchId }, { branchId: null, kind: 'test' }];
  const rows = await WhatsAppMessage.find(filter).sort({ createdAt: -1 }).limit(100).populate('memberId', 'name memberCode').lean();
  res.json(rows.map((r) => ({
    id: r._id, at: r.createdAt, kind: r.kind, campaign: r.campaignName || '', auto: !!r.auto, status: r.status, error: r.error, template: r.template,
    member: r.memberId ? { id: r.memberId._id, name: r.memberId.name, memberCode: r.memberId.memberCode } : null,
  })));
};

// ---------- the gym's own campaigns ----------

const publicCampaign = (c) => ({
  id: c._id, name: c.name, type: c.type, audience: { kind: c.audience.kind, days: c.audience.days, branchId: c.audience.branchId || null },
  template: { name: c.template.name, lang: c.template.lang, paramCount: c.template.paramCount, category: c.template.category },
  params: c.params.map((p) => ({ source: p.source, text: p.text || '' })), resendAfterDays: c.resendAfterDays, isActive: c.isActive,
  auto: { enabled: !!c.auto?.enabled, hour: c.auto?.hour ?? 9, lastRunAt: c.auto?.lastRunAt || null, lastResult: c.auto?.lastResult || '' },
});

const DEFAULT_RESEND = { birthday: 300, new_member: 365 };

// Checks what the owner sent and turns it into a campaign. The template is looked up with WhatsApp (when the account has a Business Account
// ID) so its real category and number of placeholders are used, not whatever the browser said. Returns { value } or { error }.
const cleanCampaign = async (req, cfg, existing) => {
  const b = req.body || {};
  const name = b.name !== undefined ? asText(b.name, 60) : existing?.name;
  if (!name) return { error: 'Give the campaign a name.' };

  const kind = b.audience?.kind ?? existing?.audience?.kind;
  if (!WhatsAppCampaign.AUDIENCES.includes(kind)) return { error: 'Choose who the campaign goes to.' };
  const days = engine.RANGE[kind] ? engine.clampDays(kind, b.audience?.days ?? existing?.audience?.days) : null;
  let branchId = b.audience && 'branchId' in b.audience ? b.audience.branchId : existing?.audience?.branchId;
  if (branchId) {
    if (!mongoose.isValidObjectId(branchId) || !(await Branch.exists({ _id: branchId, tenantId: req.scope.tenantId }))) return { error: 'That branch was not found in your gym.' };
  } else branchId = null;

  const tplIn = { ...(existing?.template?.toObject ? existing.template.toObject() : existing?.template || {}), ...(b.template || {}) };
  const tplName = asText(tplIn.name, 100);
  if (!/^[a-z0-9_]{1,100}$/.test(tplName)) return { error: 'Choose one of your approved templates.' };
  let paramCount = Number.isInteger(tplIn.paramCount) ? Math.min(10, Math.max(0, tplIn.paramCount)) : 0;
  let category = asText(tplIn.category, 30).toUpperCase();
  let lang = asText(tplIn.lang, 12) || 'en';
  if (cfg.wabaId) {
    const token = decrypt(cfg.tokenEnc);
    if (!token) return { error: 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.' };
    let list;
    try { list = await wa.listTemplates(cfg.wabaId, token); } catch (err) { return { error: err.message, status: 502 }; }
    const found = list.find((t) => t.name === tplName && t.lang === lang) || list.find((t) => t.name === tplName);
    if (!found) return { error: `"${tplName}" is not one of your approved templates (or not in the language ${lang}). Approve it in WhatsApp Manager first.` };
    paramCount = found.paramCount;
    category = String(found.category || '').toUpperCase();
    lang = found.lang;
  }

  const params = (b.params !== undefined ? b.params : existing?.params) || [];
  if (!Array.isArray(params) || params.length > 10) return { error: 'A template can have at most 10 values.' };
  const cleanParams = [];
  for (const p of params) {
    if (!WhatsAppCampaign.PARAM_SOURCES.includes(p?.source)) return { error: 'One of the values is not something FitzyClub can fill in.' };
    const text = p.source === 'text' ? asText(p.text, 60) : '';
    if (p.source === 'text' && !text) return { error: 'Type the fixed text for each "your own text" value.' };
    cleanParams.push({ source: p.source, text });
  }
  if (cleanParams.length < paramCount) return { error: `This template has ${paramCount} value${paramCount === 1 ? '' : 's'} to fill in ({{1}} to {{${paramCount}}}). Say what goes in each.` };

  // WhatsApp's own category decides how a message is treated, whatever the gym called it.
  let type = ['utility', 'marketing'].includes(b.type) ? b.type : existing?.type || 'utility';
  if (category === 'MARKETING') type = 'marketing';

  const resend = b.resendAfterDays !== undefined ? Number(b.resendAfterDays) : existing?.resendAfterDays ?? DEFAULT_RESEND[kind] ?? 3;
  if (!Number.isInteger(resend) || resend < 1 || resend > 3650) return { error: 'Do not send again within must be a number of days from 1 to 3650.' };

  const auto = { enabled: !!existing?.auto?.enabled, hour: existing?.auto?.hour ?? 9 };
  if (b.auto) {
    if (b.auto.hour !== undefined) {
      if (!(Number.isInteger(b.auto.hour) && b.auto.hour >= 0 && b.auto.hour <= 23)) return { error: 'The time to send is an hour from 0 to 23.' };
      auto.hour = b.auto.hour;
    }
    if (b.auto.enabled !== undefined) {
      if (typeof b.auto.enabled !== 'boolean') return { error: 'enabled must be true or false.' };
      auto.enabled = b.auto.enabled;
    }
  }
  if (auto.enabled && !cfg.consentConfirmedAt) return { error: 'Confirm member consent before turning on the daily send.' };
  const isActive = typeof b.isActive === 'boolean' ? b.isActive : existing?.isActive ?? true;

  return { value: { name, type, audience: { kind, days, branchId }, template: { name: tplName, lang, paramCount, category }, params: cleanParams, resendAfterDays: resend, auto, isActive } };
};

exports.listCampaigns = async (req, res) => {
  const rows = await WhatsAppCampaign.find({ tenantId: req.scope.tenantId }).sort({ createdAt: 1 }).lean();
  res.json(rows.map(publicCampaign));
};

exports.createCampaign = async (req, res) => {
  const cfg = await getCfg(req.scope.tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  if ((await WhatsAppCampaign.countDocuments({ tenantId: req.scope.tenantId })) >= 30) return res.status(400).json({ message: 'A gym can have up to 30 campaigns. Delete one you no longer use.' });
  const c = await cleanCampaign(req, cfg, null);
  if (c.error) return res.status(c.status || 400).json({ message: c.error });
  const doc = await WhatsAppCampaign.create({ ...c.value, tenantId: req.scope.tenantId, createdBy: req.user._id });
  logAudit(req, 'WHATSAPP_CAMPAIGN_CREATED', { type: 'Tenant', id: req.scope.tenantId, metadata: { name: doc.name, audience: doc.audience.kind, type: doc.type } });
  return res.status(201).json(publicCampaign(doc));
};

exports.updateCampaign = async (req, res) => {
  const cfg = await getCfg(req.scope.tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  const doc = mongoose.isValidObjectId(req.params.id) ? await WhatsAppCampaign.findOne({ _id: req.params.id, tenantId: req.scope.tenantId }) : null;
  if (!doc) return res.status(404).json({ message: 'Campaign not found' });
  const c = await cleanCampaign(req, cfg, doc);
  if (c.error) return res.status(c.status || 400).json({ message: c.error });
  Object.assign(doc, { name: c.value.name, type: c.value.type, audience: c.value.audience, template: c.value.template, params: c.value.params, resendAfterDays: c.value.resendAfterDays, isActive: c.value.isActive });
  doc.auto.enabled = c.value.auto.enabled && c.value.isActive;
  doc.auto.hour = c.value.auto.hour;
  await doc.save();
  logAudit(req, 'WHATSAPP_CAMPAIGN_UPDATED', { type: 'Tenant', id: req.scope.tenantId, metadata: { name: doc.name } });
  return res.json(publicCampaign(doc));
};

exports.deleteCampaign = async (req, res) => {
  const doc = mongoose.isValidObjectId(req.params.id) ? await WhatsAppCampaign.findOneAndDelete({ _id: req.params.id, tenantId: req.scope.tenantId }) : null;
  if (!doc) return res.status(404).json({ message: 'Campaign not found' });
  logAudit(req, 'WHATSAPP_CAMPAIGN_DELETED', { type: 'Tenant', id: req.scope.tenantId, metadata: { name: doc.name } });
  return res.json({ ok: true });
};

const campaignFor = async (req, res) => {
  const doc = mongoose.isValidObjectId(req.params.id) ? await WhatsAppCampaign.findOne({ _id: req.params.id, tenantId: req.scope.tenantId }) : null;
  if (!doc) res.status(404).json({ message: 'Campaign not found' });
  return doc;
};

exports.campaignPreview = async (req, res) => {
  const doc = await campaignFor(req, res);
  if (!doc) return undefined;
  const spec = engine.campaignSpec(doc);
  const g = await engine.gather({ tenantId: req.scope.tenantId, branchId: req.scope.branchId || null, spec, force: !!req.body?.force });
  return res.json({ ...previewBody(g, spec), campaign: doc.name });
};

exports.campaignSend = async (req, res) => {
  const doc = await campaignFor(req, res);
  if (!doc) return undefined;
  if (!doc.isActive) return res.status(409).json({ message: 'This campaign is switched off.' });
  const cfg = await getCfg(req.scope.tenantId);
  const out = await engine.runSend({
    cfg, spec: engine.campaignSpec(doc), tenantId: req.scope.tenantId, branchId: req.scope.branchId || null, userId: req.user._id,
    memberIds: req.body?.memberIds, force: !!req.body?.force,
  });
  if (out.status === 200) logAudit(req, 'WHATSAPP_CAMPAIGN_SEND', { type: 'Tenant', id: req.scope.tenantId, metadata: { campaign: doc.name, sent: out.body.sent, failed: out.body.failed, stopped: out.summary.stopped } });
  return res.status(out.status).json(out.body);
};

exports.campaignTest = async (req, res) => {
  const doc = await campaignFor(req, res);
  if (!doc) return undefined;
  return sendTest(req, res, engine.campaignSpec(doc), { campaignId: doc._id, campaignName: doc.name });
};

// ---------- what Meta tells us back (delivery receipts, and a member replying STOP) ----------

const STOP_WORDS = /^\s*(stop|unsubscribe|opt[\s-]?out|cancel messages)\s*[.!]*\s*$/i;

exports.hookVerify = async (req, res) => {
  const cfg = await WhatsAppConfig.findOne({ hookId: String(req.params.hookId) });
  if (!cfg) return res.status(404).end();
  const ok = req.query['hub.mode'] === 'subscribe' && typeof req.query['hub.verify_token'] === 'string'
    && req.query['hub.verify_token'].length === cfg.verifyToken.length
    && crypto.timingSafeEqual(Buffer.from(req.query['hub.verify_token']), Buffer.from(cfg.verifyToken));
  if (!ok) return res.status(403).end();
  return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
};

exports.hookReceive = async (req, res) => {
  const cfg = await WhatsAppConfig.findOne({ hookId: String(req.params.hookId) });
  if (!cfg) return res.status(404).end();

  // With the app secret saved, only a body signed by Meta is believed.
  // Without it anyone who learns the hook address could forge receipts or a member's "STOP", so an unsigned gym is refused
  // (WHATSAPP_ALLOW_UNSIGNED=on keeps the old behaviour for a server that cannot ask its gyms to add the secret yet).
  const secret = cfg.appSecretEnc ? decrypt(cfg.appSecretEnc) : null;
  if (!secret && String(process.env.WHATSAPP_ALLOW_UNSIGNED || '').toLowerCase() !== 'on') return res.status(401).end();
  if (secret) {
    const given = String(req.get('x-hub-signature-256') || '');
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest('hex')}`;
    if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return res.status(401).end();
  }
  // A gym whose switch is off is acknowledged and ignored, so Meta does not keep retrying.
  const tenant = await Tenant.findById(cfg.tenantId).select('features');
  if (!resolveFeatures(tenant)['features:whatsappBulk']) return res.status(200).end();

  const changes = (req.body?.entry || []).flatMap((e) => e.changes || []).map((c) => c.value || {});
  for (const v of changes) {
    for (const s of v.statuses || []) {
      const status = ['sent', 'delivered', 'read', 'failed'].includes(s.status) ? s.status : null;
      if (!status || !s.id) continue;
      const rank = { sent: 1, delivered: 2, read: 3, failed: 4 };
      const row = await WhatsAppMessage.findOne({ tenantId: cfg.tenantId, waMessageId: String(s.id) });
      if (row && rank[status] >= rank[row.status]) {
        row.status = status;
        if (status === 'failed') row.error = String(s.errors?.[0]?.title || s.errors?.[0]?.message || 'Not delivered').slice(0, 300);
        await row.save();
      }
    }
    for (const m of v.messages || []) {
      const text = m.text?.body || m.button?.text || '';
      const digits = String(m.from || '').replace(/\D/g, '').slice(-10);
      if (STOP_WORDS.test(text) && digits.length === 10) {
        const pattern = `${digits.split('').join('[^0-9]*')}[^0-9]*$`;
        // Never messaged again, and any agreement to promotional messages is withdrawn.
        await Member.updateMany({ tenantId: cfg.tenantId, phone: { $regex: pattern } }, { $set: { whatsappOptOut: true, whatsappMarketingOptIn: false, whatsappMarketingOptInAt: null } });
      }
    }
  }
  return res.status(200).end();
};

module.exports.__test = { paramsFor: engine.paramsFor, cleanParam: engine.cleanParam };
