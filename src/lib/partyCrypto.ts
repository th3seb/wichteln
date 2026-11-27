/**
 * Party-Notizen: AES-GCM-Verschlüsselung IM Browser, bevor die Notiz an
 * die Party-API hochgeladen wird.
 *
 * Der Party-Key steckt im Einladungslink (URL-Fragment) und wird nie an
 * den Server gesendet – der Worker behandelt den NoteToken als opak. Der
 * AES-Schlüssel wird daraus deterministisch abgeleitet (SHA-256), damit
 * jede:r Teilnehmer:in mit demselben Link dieselben Notizen entschlüsseln
 * kann (nach der Ziehung liest jede:r die Notiz des eigenen Wichtels).
 *
 * Format des NoteTokens: base64url(iv).base64url(ciphertext)
 * (IV: 12 Byte, frisch pro Verschlüsselung – wie bei den Reveal-Links).
 */

import { fromBase64Url, supportsWebCrypto, toBase64Url } from './crypto';
import { uuidFromRandom } from './uuid';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Partyschlüssel: 32 Zufallsbytes als 64 hex-Zeichen (URL-sicher). */
export const PARTY_KEY_RE = /^[0-9a-f]{64}$/;

/** Erzeugt einen neuen Party-Key (32 Zufallsbytes, hex-kodiert). */
export function newPartyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Prüft das Format eines Party-Keys. */
export function isValidPartyKey(key: string): boolean {
  return PARTY_KEY_RE.test(key);
}

/**
 * Erzeugt eine neue Teilnehmer-ID (UUID v4) – clientseitig, damit der
 * Beitritt idempotent ist (gleiche ID = eigener Eintrag wird aktualisiert).
 */
export function newParticipantId(): string {
  return uuidFromRandom(crypto.getRandomValues(new Uint8Array(16)));
}

/** Leitet den AES-256-Schlüssel aus dem Party-Key ab (SHA-256). */
async function deriveKey(partyKey: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(partyKey));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/**
 * Verschlüsselt eine Notiz und liefert den NoteToken.
 * @throws Error, wenn Web Crypto nicht verfügbar (kein HTTPS) oder der Key ungültig ist.
 */
export async function encryptNote(partyKey: string, note: string): Promise<string> {
  if (!supportsWebCrypto()) {
    throw new Error('Verschlüsselung benötigt HTTPS (Web Crypto nicht verfügbar).');
  }
  if (!PARTY_KEY_RE.test(partyKey)) {
    throw new Error('Ungültiger Party-Key.');
  }
  const key = await deriveKey(partyKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(note),
  );
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

/**
 * Entschlüsselt einen NoteToken.
 * @throws Error bei ungültigem Format, falschem Key oder Manipulation.
 */
export async function decryptNote(partyKey: string, noteToken: string): Promise<string> {
  if (!supportsWebCrypto()) {
    throw new Error('Entschlüsselung benötigt HTTPS (Web Crypto nicht verfügbar).');
  }
  if (!PARTY_KEY_RE.test(partyKey)) {
    throw new Error('Ungültiger Party-Key.');
  }
  const parts = noteToken.split('.');
  if (parts.length !== 2 || parts.some((p) => p.length === 0)) {
    throw new Error('Ungültiger NoteToken.');
  }
  const [iv, ciphertext] = parts.map(fromBase64Url);
  const key = await deriveKey(partyKey);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return decoder.decode(plaintext);
}
