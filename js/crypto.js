/**
 * Moventra Web Crypto Engine (Zero External Dependencies, Zero API Calls)
 * - SHA-256 tamper-evident hash chain for immutable movement ledger
 * - PBKDF2-SHA256 salted password/PIN hashing for App Lock
 * - AES-256-GCM authenticated encryption for .mvault backup/restore
 */

const ENC = new TextEncoder();
const DEC = new TextDecoder();

export const GENESIS_HASH = 'GENESIS_00000000000000000000000000000000000000000000000000000000';
const PBKDF2_ITERATIONS = 250000;

function requireCrypto() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API is unavailable. Use HTTPS or localhost.');
  }
  return globalThis.crypto;
}

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function randomHex(byteLen = 16) {
  const c = requireCrypto();
  const buf = new Uint8Array(byteLen);
  c.getRandomValues(buf);
  return bytesToHex(buf);
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export async function sha256Hex(text) {
  const c = requireCrypto();
  const digest = await c.subtle.digest('SHA-256', ENC.encode(text));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Computes canonical hash for a ledger entry.
 * Excludes mutable display caches if any; locks every operational field.
 */
export function movementCanonicalPayload(entry) {
  return stableStringify({
    seq: entry.seq,
    id: entry.id,
    passNo: entry.passNo,
    type: entry.type,
    itemId: entry.itemId,
    qty: entry.qty,
    fromLocId: entry.fromLocId || '',
    toLocId: entry.toLocId || '',
    partyId: entry.partyId || '',
    parentMoveId: entry.parentMoveId || '',
    vehicleNo: entry.vehicleNo || '',
    driverName: entry.driverName || '',
    challanRef: entry.challanRef || '',
    weightKg: entry.weightKg ?? null,
    dueDate: entry.dueDate || '',
    qcGrade: entry.qcGrade || '',
    reason: entry.reason || '',
    notes: entry.notes || '',
    actor: entry.actor || '',
    actorRole: entry.actorRole || '',
    createdAt: entry.createdAt,
    prevHash: entry.prevHash
  });
}

export async function computeMovementHash(entry) {
  return sha256Hex(movementCanonicalPayload(entry));
}

/**
 * Verifies the entire append-only movement chain from seq 1 -> latest.
 * Returns { valid, total, brokenAtSeq, reason, lastHash }.
 */
export async function verifyMovementChain(movements) {
  const ordered = [...movements].sort((a, b) => a.seq - b.seq);
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    if (m.seq !== i + 1) {
      return {
        valid: false,
        total: ordered.length,
        brokenAtSeq: m.seq,
        reason: `Sequence gap detected: expected #${i + 1}, found #${m.seq}.`,
        lastHash: expectedPrev
      };
    }
    if (m.prevHash !== expectedPrev) {
      return {
        valid: false,
        total: ordered.length,
        brokenAtSeq: m.seq,
        reason: `Previous-hash link broken at entry #${m.seq}.`,
        lastHash: expectedPrev
      };
    }
    const recomputed = await computeMovementHash(m);
    if (recomputed !== m.hash) {
      return {
        valid: false,
        total: ordered.length,
        brokenAtSeq: m.seq,
        reason: `Content tampered at entry #${m.seq} (${m.passNo}): hash mismatch.`,
        lastHash: expectedPrev
      };
    }
    expectedPrev = m.hash;
  }
  return {
    valid: true,
    total: ordered.length,
    brokenAtSeq: null,
    reason: ordered.length === 0 ? 'Ledger initialized (empty chain).' : `All ${ordered.length} chained entries verified cleanly.`,
    lastHash: expectedPrev
  };
}

/**
 * Constant-time string comparison to avoid timing side-channels.
 */
export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * PBKDF2 password/PIN hashing for optional App Lock (never stores plain PIN).
 */
export async function hashSecret(secret, saltHex = null) {
  const c = requireCrypto();
  const salt = saltHex ? hexToBytes(saltHex) : c.getRandomValues(new Uint8Array(16));
  const keyMat = await c.subtle.importKey('raw', ENC.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await c.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMat,
    256
  );
  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(new Uint8Array(bits)),
    iterations: PBKDF2_ITERATIONS
  };
}

export async function verifySecret(secret, stored) {
  if (!stored || !stored.saltHex || !stored.hashHex) return false;
  const c = requireCrypto();
  const salt = hexToBytes(stored.saltHex);
  const keyMat = await c.subtle.importKey('raw', ENC.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await c.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: stored.iterations || PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMat,
    256
  );
  return safeEqualHex(bytesToHex(new Uint8Array(bits)), stored.hashHex);
}

function hexToBytes(hex) {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function deriveAesKey(passphrase, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const c = requireCrypto();
  const keyMat = await c.subtle.importKey('raw', ENC.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts full Moventra backup payload into an authenticated .mvault JSON envelope.
 */
export async function encryptVaultBackup(payloadObj, passphrase) {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters.');
  }
  const c = requireCrypto();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plaintext = ENC.encode(JSON.stringify(payloadObj));
  const checksum = await sha256Hex(JSON.stringify(payloadObj));
  const ciphertext = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    format: 'MOVENTRA_MVAULT_V1',
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    createdAt: new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    checksum,
    data: bytesToBase64(new Uint8Array(ciphertext))
  };
}

/**
 * Decrypts and verifies a .mvault backup envelope.
 */
export async function decryptVaultBackup(envelope, passphrase) {
  if (!envelope || envelope.format !== 'MOVENTRA_MVAULT_V1' || !envelope.data || !envelope.salt || !envelope.iv) {
    throw new Error('Invalid backup file format.');
  }
  if (!passphrase) {
    throw new Error('Please enter the backup passphrase.');
  }
  const c = requireCrypto();
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.data);
  const iterations = Number(envelope.iterations) || PBKDF2_ITERATIONS;
  const key = await deriveAesKey(passphrase, salt, iterations);

  let plaintextBuf;
  try {
    plaintextBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new Error('Wrong passphrase or backup file has been altered.');
  }
  const text = DEC.decode(plaintextBuf);
  const computed = await sha256Hex(text);
  if (envelope.checksum && !safeEqualHex(computed, envelope.checksum)) {
    throw new Error('Backup checksum verification failed.');
  }
  return JSON.parse(text);
}
