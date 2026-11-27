// A small client for Meta's WhatsApp Business Cloud API. It only ever talks to graph.facebook.com, with the gym's own access token
// (decrypted for the one call, never logged). Every function throws a WaError whose message is safe to show the gym owner.

const GRAPH = process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0';
const TIMEOUT_MS = 15000;

class WaError extends Error {
  constructor(message, { status = 502, code = null } = {}) {
    super(message);
    this.name = 'WaError';
    this.status = status;
    this.code = code;
  }
  /** The token is wrong, expired or revoked: nothing more can be sent until the gym reconnects. */
  get authFailed() { return this.code === 190 || this.status === 401; }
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
    throw new WaError(e.error_user_msg || e.message || `WhatsApp refused the request (${res.status}).`, { status: res.status, code: e.code ?? null });
  }
  return data;
};

/** Digits for the Cloud API: a bare 10-digit number is taken as Indian (+91). Null when it cannot be a phone number. */
const waNumber = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10) return `91${digits}`;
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
