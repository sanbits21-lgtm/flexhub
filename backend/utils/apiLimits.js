// How many API requests are accepted in 15 minutes.
//
// A whole gym often shares one internet address: the desk computers and every member's phone on the Wi-Fi. A single allowance per
// address ran out for all of them together. So a signed-in person now has their own allowance, requests with no sign-in still share
// one per address, and everything from one address has a higher ceiling over both. The much tighter limits on signing in, signing
// up and resetting passwords are separate (see app.js) and stay per address.
const jwt = require('jsonwebtoken');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { sharedStore } = require('./clusterRateStore');

const WINDOW_MS = 15 * 60 * 1000;
const DEFAULTS = { anonymous: 300, perPerson: 600, perAddress: 3000 };
const positive = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);

// Who is asking, from a genuine and unexpired sign-in token; null for anything else (no token, forged, expired, another kind of token).
// This only decides which allowance a request counts against. Whether it is allowed in at all is still decided by protect().
const signedInAs = (req) => {
  if (req.rateLimitPerson !== undefined) return req.rateLimitPerson;
  let who = null;
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const t = jwt.verify(header.slice(7), process.env.JWT_SECRET);
      if (t.id && (t.actorType === 'user' || t.actorType === 'member')) who = `${t.actorType}:${t.id}`;
    } catch { /* counts as not signed in */ }
  }
  req.rateLimitPerson = who;
  return who;
};

// WhatsApp reports each message as sent, delivered and read from a few addresses of Meta's own: one campaign is far more than an
// anonymous visitor's allowance. These calls carry a signature the route checks, and still count against the address ceiling.
const isWhatsAppCallback = (req) => req.path.startsWith('/whatsapp/hook/');

/** The middleware to mount on /api: first the ceiling for the address, then the allowance for the person (or the anonymous address). */
const apiLimits = () => {
  const anonymous = positive('RATE_LIMIT_ANONYMOUS', DEFAULTS.anonymous);
  const perPerson = positive('RATE_LIMIT_PER_PERSON', DEFAULTS.perPerson);
  const common = { windowMs: WINDOW_MS, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests. Please wait a few minutes and try again.' } };
  return [
    rateLimit({ ...common, ...sharedStore('api-address'), limit: positive('RATE_LIMIT_PER_ADDRESS', DEFAULTS.perAddress) }),
    rateLimit({
      ...common,
      ...sharedStore('api'),
      limit: (req) => (signedInAs(req) ? perPerson : anonymous),
      keyGenerator: (req) => signedInAs(req) || ipKeyGenerator(req.ip),
      skip: isWhatsAppCallback,
    }),
  ];
};

module.exports = { apiLimits, signedInAs, DEFAULTS };
