const Tenant = require('../models/Tenant');
const WhatsAppConfig = require('../models/WhatsAppConfig');
const WhatsAppCampaign = require('../models/WhatsAppCampaign');
const { resolveFeatures } = require('./features');
const engine = require('./whatsappEngine');

// The optional daily send. A gym chooses, for a reminder or one of its campaigns, an hour of the day (India time); this checks every few
// minutes and sends what is due. It is only a person pressing Send at a set time: the same checks, limits, opt-outs and log apply.
//
// "Due" = the chosen hour has started, no more than 3 hours ago, and it has not run today. Allowing a few hours covers a server that was
// restarted at the chosen time; a day is never run twice (the date is recorded) and two servers cannot both send (the per-gym lock).

const CATCH_UP_HOURS = 3;
const KINDS = ['expiring', 'expired'];

const isDue = (hour, nowHour) => nowHour >= hour && nowHour < hour + CATCH_UP_HOURS;

const describe = (out) => {
  if (out.status !== 200) return String(out.body?.message || 'Not sent').slice(0, 200);
  const b = out.body;
  const bits = [`${b.sent} sent`];
  if (b.failed) bits.push(`${b.failed} failed`);
  if (b.stoppedReason) bits.push(`stopped: ${b.stoppedReason}`);
  return bits.join(', ').slice(0, 200);
};

/** Runs everything due at `now`. Returns what was sent, for tests and the log. */
const runDue = async (now = new Date()) => {
  const t = engine.istParts(now);
  const ran = [];
  const configs = await WhatsAppConfig.find({ consentConfirmedAt: { $ne: null } });
  for (const cfg of configs) {
    const tenant = await Tenant.findById(cfg.tenantId).select('features isActive status');
    if (!tenant || !resolveFeatures(tenant)['features:whatsappBulk']) continue;

    // The two built-in reminders
    for (const kind of KINDS) {
      const a = cfg.auto?.[kind];
      if (!a?.enabled || a.lastRunDate === t.date || !isDue(a.hour, t.hour) || !cfg.templates?.[kind]?.name) continue;
      const out = await engine.runSend({ cfg, spec: engine.builtinSpec(cfg, kind, a.days), tenantId: cfg.tenantId, auto: true });
      if (out.body?.locked) continue; // a person is sending right now: try again at the next check, nothing is recorded as run
      await WhatsAppConfig.updateOne({ _id: cfg._id }, { $set: { [`auto.${kind}.lastRunDate`]: t.date, [`auto.${kind}.lastRunAt`]: now, [`auto.${kind}.lastResult`]: describe(out) } });
      ran.push({ tenantId: String(cfg.tenantId), kind, ...out.summary });
    }

    // The gym's own campaigns
    const campaigns = await WhatsAppCampaign.find({ tenantId: cfg.tenantId, isActive: true, 'auto.enabled': true, 'auto.lastRunDate': { $ne: t.date } });
    for (const c of campaigns) {
      if (!isDue(c.auto.hour, t.hour)) continue;
      const out = await engine.runSend({ cfg, spec: engine.campaignSpec(c), tenantId: cfg.tenantId, auto: true });
      if (out.body?.locked) continue;
      await WhatsAppCampaign.updateOne({ _id: c._id }, { $set: { 'auto.lastRunDate': t.date, 'auto.lastRunAt': now, 'auto.lastResult': describe(out) } });
      ran.push({ tenantId: String(cfg.tenantId), campaign: c.name, ...out.summary });
    }
  }
  return ran;
};

const TEN_MINUTES = 10 * 60 * 1000;

/** Starts the check for the life of the server. WHATSAPP_AUTO=off turns it off (one server only should run it if you run several). */
const startWhatsAppScheduler = () => {
  if (String(process.env.WHATSAPP_AUTO || 'on').toLowerCase() === 'off') return;
  const tick = () => runDue().catch((e) => console.error('WhatsApp daily send failed:', e.message));
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, TEN_MINUTES).unref();
};

module.exports = { runDue, startWhatsAppScheduler, isDue };
