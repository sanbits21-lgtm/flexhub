const crypto = require('crypto');
const Member = require('../models/Member');
const Tenant = require('../models/Tenant');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const { resolveFeatures } = require('../utils/features');
const { encrypt, decrypt } = require('../utils/secretBox');
const { logAudit } = require('../utils/audit');
const wa = require('../utils/whatsappCloud');

// Bulk WhatsApp reminders through the GYM'S OWN WhatsApp Business (Cloud API) account (features:whatsappBulk, off until switched on).
// The gym buys and owns the number, connects it here, and approves its own message templates with Meta; FitzyClub keeps the
// credentials encrypted and sends on the gym's behalf. Members who opted out, have no usable number, or were messaged recently are
// never sent to. Nothing here changes the free one-by-one WhatsApp links.

const DAY = 86400000;
const CAP_PER_SEND = 300; // one send is limited so a slip cannot message the whole member list at once
const DAILY_CAP = () => Number(process.env.WHATSAPP_DAILY_CAP) || 1000;
const RECENT_DAYS = 3; // the same reminder is not sent to the same member again within this many days, unless forced
const CONCURRENCY = 5;
const KINDS = ['expiring', 'expired'];

const origin = () => String(process.env.PUBLIC_URL || '').replace(/\/$/, '');
const hookUrl = (cfg) => `${origin() || ''}/api/whatsapp/hook/${cfg.hookId}`;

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
    consentConfirmedAt: cfg.consentConfirmedAt,
    ready: !!(cfg.consentConfirmedAt && cfg.templates?.expiring?.name),
    // the setup token is for the owner only: a branch manager sends reminders but does not set up the connection
    webhook: owner ? { url: hookUrl(cfg), verifyToken: cfg.verifyToken } : null,
    lastError: cfg.lastError || '',
    lastCheckedAt: cfg.lastCheckedAt,
    connectedAt: cfg.connectedAt,
    dailyLimit: DAILY_CAP(),
    maxPerSend: CAP_PER_SEND,
  };
};

const getCfg = (tenantId) => WhatsAppConfig.findOne({ tenantId });
const fail = (res, err) => {
  if (err instanceof wa.WaError) return res.status(err.authFailed ? 400 : 502).json({ message: err.message, code: 'whatsapp' });
  throw err;
};
const asText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- connection ----------

exports.getConfig = async (req, res) => {
  res.json(publicConfig(await getCfg(req.scope.tenantId), { owner: req.user.role === 'tenant-admin' }));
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
  if (info) { cfg.displayPhone = info.displayPhone; cfg.verifiedName = info.verifiedName; cfg.quality = info.quality; cfg.lastError = ''; }
  if (b.wabaId !== undefined) cfg.wabaId = String(b.wabaId).trim();
  if (typeof b.appSecret === 'string' && b.appSecret.trim()) cfg.appSecretEnc = encrypt(b.appSecret.trim());
  if (b.appSecret === null) cfg.appSecretEnc = '';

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
  await cfg.save();
  logAudit(req, 'WHATSAPP_CONFIG_SAVED', { type: 'Tenant', id: tenantId, metadata: { reconnected: changedLogin, consent: !!cfg.consentConfirmedAt } });
  res.json(publicConfig(cfg));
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
    res.json(publicConfig(cfg));
  } catch (err) {
    if (!(err instanceof wa.WaError)) throw err;
    cfg.lastError = err.message.slice(0, 300);
    cfg.lastCheckedAt = new Date();
    await cfg.save();
    res.status(400).json({ message: err.message, code: 'whatsapp' });
  }
};

exports.disconnect = async (req, res) => {
  await WhatsAppConfig.deleteOne({ tenantId: req.scope.tenantId });
  logAudit(req, 'WHATSAPP_DISCONNECTED', { type: 'Tenant', id: req.scope.tenantId });
  res.json(publicConfig(null));
};

// The templates the gym has already had approved, so it can pick them instead of typing names.
exports.templates = async (req, res) => {
  const cfg = await getCfg(req.scope.tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  if (!cfg.wabaId) return res.status(400).json({ message: 'Add your WhatsApp Business Account ID to list your templates.' });
  const token = decrypt(cfg.tokenEnc);
  if (!token) return res.status(409).json({ message: 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.' });
  try { res.json({ templates: await wa.listTemplates(cfg.wabaId, token) }); } catch (err) { fail(res, err); }
};

// ---------- sending ----------

// WhatsApp refuses a value with line breaks, tabs or a run of spaces, and an empty one. A name typed any old way must still go out.
const cleanParam = (v) => {
  const t = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 60);
  return t || '-';
};

const paramsFor = (kind, member, gym, now) => {
  const end = new Date(member.membershipEnd);
  const left = Math.ceil((end - now) / DAY);
  const label = kind === 'expired' ? 'ended' : left <= 0 ? 'today' : `${left} day${left === 1 ? '' : 's'} left`;
  const date = end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const first = String(member.name || '').trim().split(/\s+/)[0] || 'there';
  return [cleanParam(first), cleanParam(gym), date, label];
};

// Who a reminder would go to, and why anyone is left out. Always inside the caller's own gym (and branch, for a branch manager).
const findRecipients = async (req, { kind, days, branchId, memberIds, force }) => {
  const now = new Date();
  const scope = { tenantId: req.scope.tenantId };
  if (req.scope.branchId) scope.branchId = req.scope.branchId;
  else if (branchId) scope.branchId = branchId;

  const window = kind === 'expiring' ? Math.min(30, Math.max(1, Number(days) || 7)) : Math.min(90, Math.max(1, Number(days) || 30));
  const dateFilter = kind === 'expiring'
    ? { membershipEnd: { $gte: now, $lte: new Date(now.getTime() + window * DAY) }, membershipStatus: 'active' }
    : { membershipEnd: { $lt: now, $gte: new Date(now.getTime() - window * DAY) }, membershipStatus: { $in: ['active', 'expired'] } };
  const query = { ...scope, isActive: true, ...dateFilter };
  if (Array.isArray(memberIds) && memberIds.length) query._id = { $in: memberIds.slice(0, 2000) };

  const candidates = await Member.find(query).select('name phone branchId membershipEnd whatsappOptOut').sort({ membershipEnd: 1 }).limit(2000).lean();
  const recent = candidates.length && !force
    ? new Set((await WhatsAppMessage.find({
      tenantId: req.scope.tenantId, kind, memberId: { $in: candidates.map((m) => m._id) }, status: { $ne: 'failed' }, createdAt: { $gte: new Date(now.getTime() - RECENT_DAYS * DAY) },
    }).select('memberId').lean()).map((r) => String(r.memberId)))
    : new Set();

  const skipped = { optedOut: 0, noPhone: 0, recentlySent: 0 };
  const recipients = [];
  for (const m of candidates) {
    if (m.whatsappOptOut) skipped.optedOut += 1;
    else if (!wa.waNumber(m.phone)) skipped.noPhone += 1;
    else if (recent.has(String(m._id))) skipped.recentlySent += 1;
    else recipients.push(m);
  }
  return { recipients, skipped, window, now };
};

exports.preview = async (req, res) => {
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : null;
  if (!kind) return res.status(400).json({ message: 'kind must be "expiring" or "expired".' });
  const { recipients, skipped, window } = await findRecipients(req, { kind, days: req.body.days, branchId: req.body.branchId, force: !!req.body.force });
  res.json({
    kind, days: window, willSend: Math.min(recipients.length, CAP_PER_SEND), total: recipients.length, skipped,
    people: recipients.slice(0, 50).map((m) => ({ id: m._id, name: m.name, endsOn: m.membershipEnd })),
    maxPerSend: CAP_PER_SEND,
  });
};

const pool = async (items, size, fn) => {
  let next = 0;
  const run = async () => { while (next < items.length) { const i = next; next += 1; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
};

exports.send = async (req, res) => {
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : null;
  if (!kind) return res.status(400).json({ message: 'kind must be "expiring" or "expired".' });
  const tenantId = req.scope.tenantId;
  const cfg = await getCfg(tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  if (!cfg.consentConfirmedAt) return res.status(409).json({ message: 'Confirm that your members agreed to receive WhatsApp messages from your gym before sending.' });
  const tpl = cfg.templates?.[kind];
  if (!tpl?.name) return res.status(409).json({ message: `Choose the approved template for "${kind}" reminders first.` });
  const token = decrypt(cfg.tokenEnc);
  if (!token) return res.status(409).json({ message: 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.' });

  const sentToday = await WhatsAppMessage.countDocuments({ tenantId, kind: { $ne: 'test' }, status: { $ne: 'failed' }, createdAt: { $gte: new Date(Date.now() - DAY) } });
  const room = DAILY_CAP() - sentToday;
  if (room <= 0) return res.status(429).json({ message: `The daily limit of ${DAILY_CAP()} WhatsApp messages is used up. Try again tomorrow.` });

  // One send at a time per gym: a double click, or two staff, would otherwise message the same people twice. The lock expires by itself.
  const locked = await WhatsAppConfig.findOneAndUpdate(
    { _id: cfg._id, $or: [{ sendingUntil: null }, { sendingUntil: { $lt: new Date() } }] },
    { $set: { sendingUntil: new Date(Date.now() + 5 * 60000) } },
  );
  if (!locked) return res.status(409).json({ message: 'A send is already running for your gym. Wait for it to finish, then check the log.' });

  try {
    const { recipients, skipped, now } = await findRecipients(req, { kind, days: req.body.days, branchId: req.body.branchId, memberIds: req.body.memberIds, force: !!req.body.force });
    const batch = recipients.slice(0, Math.min(CAP_PER_SEND, room));
    const gym = (await Tenant.findById(tenantId).select('name').lean())?.name || 'your gym';

    const results = [];
    let stopped = false;
    let stoppedReason = '';
    let systemicFailures = 0;
    await pool(batch, CONCURRENCY, async (m) => {
      if (stopped) return; // not attempted: left for a later send, nothing is logged for it
      const to = wa.waNumber(m.phone);
      let status = 'sent'; let error = ''; let waMessageId = '';
      try {
        const params = paramsFor(kind, m, gym, now).slice(0, tpl.paramCount ?? 4);
        ({ messageId: waMessageId } = await wa.sendTemplate({ phoneNumberId: cfg.phoneNumberId, token, to, name: tpl.name, lang: tpl.lang, params }));
      } catch (err) {
        status = 'failed';
        error = String(err.message || 'Could not send').slice(0, 300);
        // A rejected token stops everything at once. Other gym-level problems (template, account, speed) stop it once they repeat, so one
        // broken template does not fail hundreds of messages. A single unreachable member (not on WhatsApp) never stops anyone else.
        if (err.authFailed) { stopped = true; stoppedReason = error; cfg.lastError = error; }
        else if (err.systemic) {
          systemicFailures += 1;
          if (systemicFailures >= 3 && !stopped) { stopped = true; stoppedReason = error; }
        }
      }
      await WhatsAppMessage.create({
        tenantId, branchId: m.branchId, memberId: m._id, kind, template: tpl.name, phoneLast4: String(to).slice(-4), waMessageId, status, error, sentBy: req.user._id,
      });
      results.push({ memberId: m._id, ok: status === 'sent', error });
    });
    if (stopped && !cfg.lastError) cfg.lastError = stoppedReason;
    if (stopped) await cfg.save();

    const sent = results.filter((r) => r.ok).length;
    logAudit(req, 'WHATSAPP_BULK_SEND', { type: 'Tenant', id: tenantId, metadata: { kind, sent, failed: results.length - sent, stopped: !!stopped } });
    res.json({
      sent, failed: results.length - sent, skipped, notSentBecauseOfLimit: Math.max(0, recipients.length - batch.length),
      notAttempted: batch.length - results.length, stoppedReason: stopped ? stoppedReason : '',
      results: results.filter((r) => !r.ok).slice(0, 50),
    });
  } finally {
    await WhatsAppConfig.updateOne({ _id: cfg._id }, { $set: { sendingUntil: null } });
  }
};

// One message to a number the owner types, to see that the connection and template really work, before sending to members.
exports.test = async (req, res) => {
  const tenantId = req.scope.tenantId;
  const cfg = await getCfg(tenantId);
  if (!cfg) return res.status(409).json({ message: 'Connect your WhatsApp account first.' });
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : 'expiring';
  const tpl = cfg.templates?.[kind];
  if (!tpl?.name) return res.status(409).json({ message: `Choose the approved template for "${kind}" reminders first.` });
  const to = wa.waNumber(req.body?.to);
  if (!to) return res.status(400).json({ message: 'Enter a phone number WhatsApp can use, with 10 digits.' });
  const token = decrypt(cfg.tokenEnc);
  if (!token) return res.status(409).json({ message: 'Your saved WhatsApp access could not be read. Paste the access token again to reconnect.' });
  const gym = (await Tenant.findById(tenantId).select('name').lean())?.name || 'your gym';
  const sample = { name: 'Test Member', membershipEnd: new Date(Date.now() + 3 * DAY) };
  let status = 'sent'; let error = ''; let waMessageId = '';
  try {
    ({ messageId: waMessageId } = await wa.sendTemplate({ phoneNumberId: cfg.phoneNumberId, token, to, name: tpl.name, lang: tpl.lang, params: paramsFor(kind, sample, gym, new Date()).slice(0, tpl.paramCount ?? 4) }));
  } catch (err) {
    status = 'failed'; error = String(err.message).slice(0, 300);
  }
  await WhatsAppMessage.create({ tenantId, kind: 'test', template: tpl.name, phoneLast4: to.slice(-4), waMessageId, status, error, sentBy: req.user._id });
  if (status === 'failed') return res.status(502).json({ message: error, code: 'whatsapp' });
  res.json({ ok: true });
};

exports.messages = async (req, res) => {
  const filter = { tenantId: req.scope.tenantId };
  if (req.scope.branchId) filter.$or = [{ branchId: req.scope.branchId }, { branchId: null, kind: 'test' }];
  const rows = await WhatsAppMessage.find(filter).sort({ createdAt: -1 }).limit(100).populate('memberId', 'name memberCode').lean();
  res.json(rows.map((r) => ({
    id: r._id, at: r.createdAt, kind: r.kind, status: r.status, error: r.error, template: r.template,
    member: r.memberId ? { id: r.memberId._id, name: r.memberId.name, memberCode: r.memberId.memberCode } : null,
  })));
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
  res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
};

exports.hookReceive = async (req, res) => {
  const cfg = await WhatsAppConfig.findOne({ hookId: String(req.params.hookId) });
  if (!cfg) return res.status(404).end();

  // With the app secret saved, only a body signed by Meta is believed.
  const secret = cfg.appSecretEnc ? decrypt(cfg.appSecretEnc) : null;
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
        await Member.updateMany({ tenantId: cfg.tenantId, phone: { $regex: pattern } }, { $set: { whatsappOptOut: true } });
      }
    }
  }
  res.status(200).end();
};

module.exports.__test = { paramsFor, cleanParam };
