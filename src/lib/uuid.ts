/**
 * Eindeutige IDs für Teilnehmer.
 *
 * crypto.randomUUID() ist nur in "Secure Contexts" (HTTPS oder localhost)
 * verfügbar. Wird die App über Plain-HTTP an eine LAN-IP ausgeliefert
 * (z. B. http://192.168.1.114), existiert die Funktion im Browser nicht –
 * das Hinzufügen von Teilnehmer:innen warf dann einen TypeError.
 *
 * Der Fallback nutzt crypto.getRandomValues(), das auch ohne Secure Context
 * verfügbar ist. Teilnehmer-IDs sind reine Identifikatoren ohne
 * Sicherheitsanspruch, kryptografisch sichere Zufallsbytes genügen hier.
 */

/** Baut aus 16 Zufallsbytes eine UUID im v4-Format (Version- und Variant-Bits gesetzt). */
export function uuidFromRandom(bytes: Uint8Array): string {
  const b = new Uint8Array(16);
  for (let i = 0; i < 16; i++) b[i] = bytes[i];
  b[6] = (b[6] & 0x0f) | 0x40; // Version 4
  b[8] = (b[8] & 0x3f) | 0x80; // Variant (10xx)
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

/** Liefert eine neue eindeutige ID (UUID-Format) – auch ohne Secure Context. */
export function makeId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const buf = new Uint8Array(16);
    c.getRandomValues(buf);
    return uuidFromRandom(buf);
  }
  // Letzter Ausweg (praktisch nie erreichbar): Zeitstempel + Math.random.
  return `${Date.now().toString(16)}-${Math.floor(Math.random() * 2 ** 32)
    .toString(16)
    .padStart(8, '0')}`;
}
