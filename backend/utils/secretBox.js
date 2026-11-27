const crypto = require('crypto');

// Encrypts a secret (a gym's WhatsApp access token) before it is stored, so a copy of the database alone does not hand anyone the
// key to the gym's WhatsApp account. AES-256-GCM: tampering with the stored text makes decryption fail instead of returning garbage.
//
// The key is SECRETS_KEY (any long random string) when set. Otherwise it is derived from JWT_SECRET, which works but means changing
// JWT_SECRET makes stored secrets unreadable (each gym would reconnect WhatsApp). Set SECRETS_KEY in production to avoid that.

const keyBytes = () => {
  const source = process.env.SECRETS_KEY || process.env.JWT_SECRET;
  if (!source) throw new Error('SECRETS_KEY (or JWT_SECRET) is not set, so secrets cannot be stored.');
  return crypto.scryptSync(source, 'fitzyclub-secretbox-v1', 32);
};

const encrypt = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
};

/** The original text, or null when it cannot be read (wrong key, damaged, or never set). Never throws. */
const decrypt = (stored) => {
  try {
    const [v, iv, tag, data] = String(stored || '').split(':');
    if (v !== 'v1' || !iv || !tag || !data) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
};

module.exports = { encrypt, decrypt };
