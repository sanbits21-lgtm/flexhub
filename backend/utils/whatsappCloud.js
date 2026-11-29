// A small client for Meta's WhatsApp Business Cloud API. It only ever talks to graph.facebook.com, with the gym's own access token
// (decrypted for the one call, never logged). Every function throws a WaError whose message is safe to show the gym owner.

const GRAPH = process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0';
const TIMEOUT_MS = 15000;

// WhatsApp's own error text is written for developers. These are what a gym owner is told instead, by WhatsApp error code.
const FRIENDLY = {
  190: 'WhatsApp rejected the saved access token (it may have expired). Open the WhatsApp page and paste a new permanent access token.',
  4: 'WhatsApp says too many requests were made. Wait a few minutes and try again.',
  80007: 'You are sending faster than your WhatsApp account allows. Wait a few minutes and send the rest again.',
  130429: 'You are sending too fast for your WhatsApp account. Wait a few minutes and send the rest again.',
  131026: 'This number is not on WhatsApp, or cannot receive this message.',
  131047: 'WhatsApp would not deliver this message to this number.',
  131048: 'WhatsApp paused sending because too many of your messages were reported or blocked. Wait, and review your message wording.',
  131049: 'WhatsApp did not deliver this one, to keep this member from getting too many business messages. It can be tried another day.',
  131050: 'This member asked WhatsApp to stop messages like this from your gym.',
  131056: 'Too many messages to this same member from your number in a short time.',
  132000: 'The template needs a different number of values than FitzyClub sends (name, gym, end date, days left). Edit the template, or choose the right one.',
  132001: 'The template was not found for that name and language, or is not approved yet. Check the exact name and language in WhatsApp Manager.',
  132005: 'The template text is too long once it is filled in.',
  132007: 'WhatsApp rejected the template wording (content policy). Edit it in WhatsApp Manager.',
  132012: 'A value does not fit the template (check the placeholders in WhatsApp Manager).',
  132015: 'WhatsApp paused this template because of quality. Edit or replace it in WhatsApp Manager.',
  132016: 'WhatsApp disabled this template. Create a new one in WhatsApp Manager.',
  133010: 'This WhatsApp number is not registered for the Cloud API yet. Finish its setup in Meta.',
  368: 'WhatsApp has temporarily blocked this account from sending. Check the account status in WhatsApp Manager.',
};
// Problems with the gym's setup or account, not with one member: sending more only repeats them, so a send stops when these repeat.
const SYSTEMIC = new Set([190, 4, 80007, 130429, 131048, 132000, 132001, 132005, 132007, 132012, 132015, 132016, 133010, 368]);

class WaError extends Error {
  constructor(message, { status = 502, code = null } = {}) {
    super(message);
    this.name = 'WaError';
    this.status = status;
    this.code = code;
  }
  /** The token is wrong, expired or revoked: nothing more can be sent until the gym reconnects. */
  get authFailed() { return this.code === 190 || this.status === 401; }
  /** A gym-level problem (template, account, rate), not one unreachable member. */
  get systemic() { return SYSTEMIC.has(this.code) || this.status === 401 || this.status === 429; }
}

const graph = async (path, { token, method = 'GET', body } = {}) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${GRAPH}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } catch (err) {
    throw new WaError(err.name === 'AbortError' ? 'WhatsApp did not answer in time. Try again in a moment.' : 'Could not reach WhatsApp. Check the internet connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error || {};
    throw new WaError(FRIENDLY[e.code] || e.error_user_msg || e.message || `WhatsApp refused the request (${res.status}).`, { status: res.status, code: e.code ?? null });
  }
  return data;
};

/** Digits for the Cloud API: a bare 10-digit number is taken as Indian (+91). Null when it cannot be a phone number. */
const waNumber = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  // A 10-digit Indian mobile starts with 6 to 9; anything else (a landline, a typo) cannot receive WhatsApp, so it is not sent to.
  if (digits.length === 10) return /^[6-9]/.test(digits) ? `91${digits}` : null;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
};

/** Proves the credentials work and says whose number this is. */
const getPhoneInfo = async (phoneNumberId, token) => {
  const d = await graph(`/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`, { token });
  return { displayPhone: d.display_phone_number || '', verifiedName: d.verified_name || '', quality: d.quality_rating || '' };
};

/** The gym's approved templates, with how many {{n}} placeholders each body has. */
const listTemplates = async (wabaId, token) => {
  const d = await graph(`/${encodeURIComponent(wabaId)}/message_templates?status=APPROVED&limit=100&fields=name,language,category,components`, { token });
  return (d.data || []).map((t) => {
    const body = (t.components || []).find((c) => c.type === 'BODY');
    const text = body?.text || '';
    const nums = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    return { name: t.name, lang: t.language, category: t.category, text, paramCount: nums.length ? Math.max(...nums) : 0 };
  });
};

/** Sends an approved template with its body placeholders filled in. Returns the message id WhatsApp gives it. */
const sendTemplate = async ({ phoneNumberId, token, to, name, lang, params }) => {
  const d = await graph(`/${encodeURIComponent(phoneNumberId)}/messages`, {
    token,
    method: 'POST',
    body: {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name,
        language: { code: lang || 'en' },
        components: params.length ? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text).slice(0, 200) })) }] : [],
      },
    },
  });
  return { messageId: d.messages?.[0]?.id || '' };
};

module.exports = { WaError, waNumber, getPhoneInfo, listTemplates, sendTemplate };
