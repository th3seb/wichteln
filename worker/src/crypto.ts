/**
 * Kryptographische Helfer für den Worker: PBKDF2-Passwort-Hashing,
 * Hex-Konvertierung und kryptografisch zufällige Tokens/UUIDs.
 *
 * Alles nutzt ausschließlich die Web-Crypto-API (crypto.subtle und
 * crypto.getRandomValues), die in Cloudflare Workers und in der
 * Node.js-Testumgebung (>= 15) verfügbar ist.
 */

import { PBKDF2_ITERATIONS } from './types.js';

const SALT_BYTES = 16;
const KEY_BYTES = 32;

const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error('Ungültige Hex-Zeichenfolge.');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error('Ungültige Hex-Zeichenfolge.');
    out[i] = byte;
  }
  return out;
}

/**
 * Leert ein Byte-Array zeitlich unabhängig von seinem Inhalt ab (konstante Zeit).
 */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function deriveKeyBits(
  password: string,
  salt: Uint8Array,
  iterations: number,
  keyBytes: number,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    keyBytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Hash ein Passwort mit PBKDF2-SHA256 und zufälligem Salz.
 * Rückgabeformat: "<iterationen>:<saltHex>:<hashHex>".
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await deriveKeyBits(password, salt, PBKDF2_ITERATIONS, KEY_BYTES);
  return `${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(hash)}`;
}

/**
 * Prüft ein Passwort gegen einen mit `hashPassword` erzeugten Hash.
 * Liefert `false` (anstatt zu werfen), wenn das Format ungültig ist.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [iterStr, saltHex, hashHex] = parts;
  const iterations = Number.parseInt(iterStr, 10);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = hexToBytes(saltHex);
    expected = hexToBytes(hashHex);
  } catch {
    return false;
  }
  const actual = await deriveKeyBits(password, salt, iterations, KEY_BYTES);
  return constantTimeEqual(actual, expected);
}

/** Kryptografisch zufälliges hex-Token (64 Zeichen / 32 Byte). */
export function randomToken(byteLength = 32): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

/** UUID v4 aus crypto.getRandomValues() (keine Abhängigkeit von crypto.randomUUID). */
export function uuidV4(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // Version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // Variant (IETF)
  const hex = bytesToHex(bytes);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
