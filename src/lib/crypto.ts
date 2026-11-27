/**
 * Verschlüsselung persönlicher Wichtel-Zuteilungen mit Web Crypto (AES-GCM, 256 Bit).
 *
 * Der persönliche Link für abwesende Teilnehmer hat die Form:
 *
 *   <Basis-URL>#/view/<base64url(iv)>.<base64url(key)>.<base64url(ciphertext)>
 *
 * Wichtig:
 *  - Echte AES-GCM-Verschlüsselung (nicht nur Base64-Kodierung!).
 *  - Alles Geheime (Schlüssel, Initialisierungsvektor, Chiffretext) liegt
 *    ausschließlich im URL-Fragment (#...). Fragmente sendet der Browser
 *    nicht an den Server – der Schlüssel geht also nirgendwo über die Leitung.
 *  - Pro Link wird ein frischer Zufallsschlüssel und ein frischer IV erzeugt,
 *    daher sieht jeder Link anders aus, auch bei gleicher Zuteilung.
 */

/**
 * Liefert true, wenn die Web-Crypto-API (crypto.subtle) verfügbar ist.
 * Sie existiert nur in "Secure Contexts" (HTTPS oder localhost) und fehlt
 * daher über Plain-HTTP an einer LAN-IP. In dem Fall sind die
 * verschlüsselten Links für Abwesende nicht nutzbar – die App zeigt dann
 * eine verständliche Fehlermeldung statt stumm zu fehlschlagen.
 */
export function supportsWebCrypto(): boolean {
  return typeof globalThis.crypto?.subtle !== 'undefined';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Base64url ohne Padding – für URL-freundliche Binärdaten. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Umkehrung von {@link toBase64Url}. */
export function fromBase64Url(value: string): Uint8Array {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Verschlüsselt eine Zuteilung (z. B. den Namen des Wichtels) und liefert
 * den Token für den URL-Fragment-Link.
 */
export async function encryptAssignment(plaintext: string): Promise<string> {
  const rawKey = crypto.getRandomValues(new Uint8Array(32)); // AES-256
  const iv = crypto.getRandomValues(new Uint8Array(12)); // GCM-Standardlänge

  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext),
  );

  return [toBase64Url(iv), toBase64Url(rawKey), toBase64Url(new Uint8Array(ciphertext))].join('.');
}

/**
 * Entschlüsselt einen Token aus dem URL-Fragment und liefert die Zuteilung zurück.
 * @throws Error bei ungültigem oder manipuliertem Token.
 */
export async function decryptAssignment(token: string): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new Error('Ungültiger Token.');
  }
  const [iv, rawKey, ciphertext] = parts.map(fromBase64Url);

  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, [
    'decrypt',
  ]);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return decoder.decode(plaintext);
}
