/**
 * Password hashing and session token helpers (security foundation, Stage 8).
 *
 * Passwords: PBKDF2-SHA-256 via WebCrypto (available in workerd), stored in
 * the PHC-style string `pbkdf2$<iterations>$<saltB64>$<hashB64>`. Iterations
 * are a constant for now; upgrading is a data-migration concern, documented
 * in Doc/SECURITY.md.
 *
 * Session tokens: 256-bit random opaque tokens. Only the SHA-256 hash is
 * stored; the raw token exists only in the cookie.
 */

const PBKDF2_ITERATIONS = 100_000;
const HASH_LENGTH_BYTES = 32;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const salt = base64ToBytes(parts[2] ?? '');
  const expected = base64ToBytes(parts[3] ?? '');
  const actual = await pbkdf2(password, salt, iterations);
  return timingSafeEqual(actual, expected);
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    HASH_LENGTH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export function generateSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return bytesToBase64(new Uint8Array(digest));
}

// ---------------------------------------------------------------------------
// Phase 7 — secret encryption at rest (AI provider API keys)
// ---------------------------------------------------------------------------

/**
 * AES-GCM encryption for third-party API keys stored in D1
 * (`ai_provider_configs.encrypted_api_key`). Format:
 * `aescgcm$v1$<ivB64>$<ctB64>`. The key is derived from ENCRYPTION_KEY via
 * SHA-256; rotating ENCRYPTION_KEY requires re-saving provider configs
 * (documented in Doc/AI-INTEGRATION.md).
 */

async function aesKeyFromSecret(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(secret: string, encryptionKey: string): Promise<string> {
  const key = await aesKeyFromSecret(encryptionKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(secret),
  );
  return `aescgcm$v1$${bytesToBase64(iv)}$${bytesToBase64(new Uint8Array(ct))}`;
}

export async function decryptSecret(encrypted: string, encryptionKey: string): Promise<string> {
  const parts = encrypted.split('$');
  if (parts.length !== 4 || parts[0] !== 'aescgcm' || parts[1] !== 'v1') {
    throw new Error('Unrecognized encrypted secret format');
  }
  const key = await aesKeyFromSecret(encryptionKey);
  const iv = base64ToBytes(parts[2] ?? '');
  const ct = base64ToBytes(parts[3] ?? '');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ct as BufferSource,
  );
  return new TextDecoder().decode(plain);
}
