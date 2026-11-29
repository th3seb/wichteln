/**
 * Party-Links und Hash-Router.
 *
 * Alle geheimen Werte liegen ausschließlich im URL-Fragment (#...) – der
 * Browser sendet Fragmente nicht an Server:
 *
 *   Einladungslink:    …/#/party/<partyId>/<key>
 *   Persönlicher Link: …/#/party/<partyId>/<key>/<pid>/<token>
 *   Admin-Link:        …/#/admin/<partyId>[/<key>]
 *   Passwort-Reset:    …/#/reset/<token>
 *   E-Mail-Bestätigung: …/#/confirm/<token>
 *
 * (Bestehende lokale Reveal-Links `#/view/<token>` bleiben unberührt.)
 */

/** UUID v4, case-insensitiv (entspricht UUID_RE auf der Worker-Seite). */
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Party-Key: 64 hex-Zeichen. */
export const PARTY_KEY_RE = /^[0-9a-f]{64}$/;

/** Persönlicher Teilnehmer-Token: 64 hex-Zeichen (klein). */
export const PARTICIPANT_TOKEN_RE = /^[0-9a-f]{64}$/;

/** Reset-Token: 64 hex-Zeichen (klein). */
export const RESET_TOKEN_RE = /^[0-9a-f]{64}$/;

/** E-Mail-Bestätigungs-Token: 64 hex-Zeichen (klein). */
export const CONFIRM_TOKEN_RE = /^[0-9a-f]{64}$/;

/* ------------------------------- Hash-Bausteine --------------------------- */

export function inviteHash(partyId: string, key: string): string {
  return `#/party/${partyId}/${key}`;
}

export function personalHash(partyId: string, key: string, pid: string, token: string): string {
  return `#/party/${partyId}/${key}/${pid}/${token}`;
}

export function adminHash(partyId: string, key?: string): string {
  return key !== undefined ? `#/admin/${partyId}/${key}` : `#/admin/${partyId}`;
}

export function resetHash(token: string): string {
  return `#/reset/${token}`;
}

export function confirmHash(token: string): string {
  return `#/confirm/${token}`;
}

/**
 * Baut aus einem Hash die vollständige URL (Basis + Fragment).
 * `base` ist für Tests injizierbar; Default ist die aktuelle App-URL.
 */
export function toFullUrl(hash: string, base?: string): string {
  const origin =
    base ?? (typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '');
  return `${origin}${hash}`;
}

/* --------------------------------- Parsing -------------------------------- */

/** Eine erkannte Party-Route im Hash. */
export type PartyRoute =
  | { kind: 'invite'; partyId: string; key: string }
  | { kind: 'personal'; partyId: string; key: string; pid: string; token: string }
  | { kind: 'admin'; partyId: string; key?: string }
  | { kind: 'reset'; token: string }
  | { kind: 'confirm'; token: string };

/**
 * Zerlegt einen Hash (#/party/…, #/admin/…, #/reset/…, #/confirm/…) in eine Route.
 * Liefert null, wenn der Hash keine Party-Route ist (→ normale App).
 */
export function parsePartyHash(hash: string): PartyRoute | null {
  const invite = hash.match(
    /^#\/party\/([0-9a-f-]+)\/([0-9a-f]{64})(?:\/([0-9a-f-]+)\/([0-9a-f]{64}))?$/i,
  );
  if (invite) {
    const partyId = invite[1] ?? '';
    const key = invite[2] ?? '';
    if (!UUID_RE.test(partyId) || !PARTY_KEY_RE.test(key)) return null;
    const pid = invite[3];
    const token = invite[4];
    if (pid !== undefined && token !== undefined) {
      if (UUID_RE.test(pid) && PARTICIPANT_TOKEN_RE.test(token)) {
        return { kind: 'personal', partyId, key, pid, token };
      }
      return null;
    }
    return { kind: 'invite', partyId, key };
  }

  const admin = hash.match(/^#\/admin\/([0-9a-f-]+)(?:\/([0-9a-f]{64}))?$/i);
  if (admin) {
    const partyId = admin[1] ?? '';
    const key = admin[2];
    if (!UUID_RE.test(partyId) || (key !== undefined && !PARTY_KEY_RE.test(key))) return null;
    return { kind: 'admin', partyId, ...(key !== undefined ? { key } : {}) };
  }

  const reset = hash.match(/^#\/reset\/([0-9a-f]{64})$/);
  if (reset) {
    const token = reset[1] ?? '';
    if (RESET_TOKEN_RE.test(token)) return { kind: 'reset', token };
  }

  const confirm = hash.match(/^#\/confirm\/([0-9a-f]{64})$/);
  if (confirm) {
    const token = confirm[1] ?? '';
    if (CONFIRM_TOKEN_RE.test(token)) return { kind: 'confirm', token };
  }
  return null;
}

/**
 * Extrahiert eine Party-Route aus einem beliebigen geteilten Link
 * (z. B. aus den Zwischenablage-Texten „…/#/party/…"). Liefert null, wenn
 * der Text keinen erkennbaren Party-Link enthält.
 */
export function extractPartyLink(text: string): PartyRoute | null {
  const hashIndex = text.indexOf('#');
  if (hashIndex === -1) return null;
  const fragment = text.slice(hashIndex).trim();
  // Party-Fragmente enthalten keine Leerzeichen – alles ab dem ersten
  // Leerzeichen ist umgebender Text (z. B. „… 🎁") und wird abgeschnitten.
  const whitespace = fragment.search(/\s/);
  return parsePartyHash(whitespace === -1 ? fragment : fragment.slice(0, whitespace));
}
