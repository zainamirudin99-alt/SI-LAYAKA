/**
 * Authenticated AES-256-GCM sealing for JAS Google OAuth `state` payloads.
 * Prevents OAuth CSRF/state forgery and keeps custom client secrets confidential
 * instead of exposing plaintext JSON in redirect URL query parameters.
 */
const crypto = require('crypto');

const STATE_TTL_MS = 15 * 60 * 1000; // 15 minutes

function deriveKey(secret) {
  const effective = String(secret || process.env.JWT_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || '');
  if (!effective) {
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
      throw new Error('Konfigurasi server tidak lengkap: JWT_SECRET wajib diset di environment produksi.');
    }
    return crypto.createHash('sha256').update('simpeg-secret-change-me-in-env').digest();
  }
  return crypto.createHash('sha256').update(effective).digest();
}

function sealOAuthState(payload, secret) {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = JSON.stringify({ ...payload, ts: Date.now() });
  const encrypted = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function openOAuthState(token, secret, maxAgeMs = STATE_TTL_MS) {
  if (!token || typeof token !== 'string') return null;
  let raw;
  try {
    raw = Buffer.from(token, 'base64url');
  } catch (_) {
    return null;
  }
  if (raw.length < 29) return null; // 12-byte IV + 16-byte auth tag + >=1 byte ciphertext
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  try {
    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || !parsed.ts) return null;
    if (Date.now() - Number(parsed.ts) > maxAgeMs) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

module.exports = { sealOAuthState, openOAuthState };
