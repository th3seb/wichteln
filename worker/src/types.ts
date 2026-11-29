/**
 * Gemeinsame Typen und Konstanten der Wichtel-Party-API (Cloudflare Worker).
 *
 * Wichtiger Grundsatz: Der Worker ist ein "dummer" Speicher für
 * bereits verschlüsselte Notizen. `noteToken` ist ein OPAQUES Token
 * (Format "iv.ct", AES-GCM mit dem Party-Schlüssel aus dem
 * URL-Fragment). Der Worker speichert es nur und entschlüsselt es nie.
 *
 * Kontenmodel: Der Party-Ersteller ("Admin") ist ein echtes Konto
 * (Benutzername + PBKDF2-gehashtes Passwort, optionale E-Mail).
 * Parteien gehören über `ownerId` zum Konto; der Zugriff auf
 * Owner-Endpunkte läuft über Session-Tokens (KV, 12 h TTL).
 */

import type { SendEmail } from './email.js';

export interface Participant {
  /** Teilnehmer-ID (UUID v4), client-seitig erzeugt (Idempotenz der Teilnahme). */
  pid: string;
  /** Anzeigename – lesbar (der Admin muss sehen, wer dabei ist). */
  name: string;
  /**
   * Verschlüsselte Notiz (Geschenkideen, Vorlieben). Opaques Token
   * "iv.ct" (base64url), AES-GCM mit dem Party-Schlüssel. Leere Notiz = undefined.
   */
  noteToken?: string;
  /**
   * Persönlicher Token (64 hex) für den persönlichen Link
   * (`#/party/<id>/<key>/<token>`). Client-seitig erzeugt bzw. vom
   * Server bei der Teilnahme vergeben.
   */
  token: string;
  /** Zeitpunkt der Teilnahme (epoch ms). */
  joinedAt: number;
  /** Zeitpunkt der letzten Änderung (epoch ms). */
  updatedAt: number;
}

export interface Party {
  /** Party-ID (UUID v4). */
  id: string;
  /** Optionaler Titel (z. B. "Advent-Wichteln 2026"). */
  title: string;
  /** Konto-ID des Erstellers ("Admin"). */
  ownerId: string;
  /** Erstellungszeitpunkt (epoch ms). */
  createdAt: number;
  /** Ablaufzeitpunkt (epoch ms) – danach read-only. */
  expiresAt: number;
  /** Optimistischer Lock: wird bei jedem Schreibzug erhöht. */
  version: number;
  /** Teilnehmerliste. */
  participants: Participant[];
  /**
   * Zuteilung drawerId -> recipientId (nach Start). `null` vor dem Start.
   * Wird vom Admin im Browser berechnet (draw.ts) und hier nur VERIFIZIERT.
   */
  assignment: Record<string, string> | null;
  /** Ob die Ziehung gestartet wurde. */
  started: boolean;
  /** Startzeitpunkt (epoch ms). */
  startedAt: number | null;
}

export interface Account {
  /** Konto-ID (UUID v4). */
  id: string;
  /** Benutzername (kleingeschrieben, eindeutig). */
  username: string;
  /** PBKDF2-Hash des Passworts: "<iter>:<saltHex>:<hashHex>". */
  passwordHash: string;
  /** Optionale E-Mail (für Passwort-Reset). */
  email?: string;
  /** Aktiver Reset-Token (kurze Gültigkeit). `undefined`/`null` = keiner. */
  resetToken?: { token: string; expiresAt: number };
  /**
   * E-Mail wurde über den Bestätigungslink verifiziert. Fehlend/`false` =
   * offen; `true` = bestätigt. Bei Konten ohne E-Mail ist der Wert irrelevant.
   */
  emailConfirmed?: boolean;
  /** Anlagezeitpunkt (epoch ms). */
  createdAt: number;
  /** Optimistischer Lock: wird bei jedem Schreibzug erhöht. */
  version: number;
}

/** Wert des KV-Schlüssels `session:<token>`. */
export interface Session {
  accountId: string;
}

/**
 * KV-Schnittstelle, die der Worker benötigt. Die echte `KVNamespace`
 * ist strukturell kompatibel; in Tests wird ein In-Memory-Doppel genutzt.
 */
export interface KVBinder {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Environment des Workers. */
export interface Env {
  PARTY_KV: KVBinder;
  /** Resend-API-Key als Worker-Secret (für Passwort-Reset-Mails). */
  RESEND_API_KEY?: string;
}

/** Optionsale Overrides (hauptsächlich für Tests). */
export interface WorkerOptions {
  /** Uhr (epoch ms). Standard: Date.now(). */
  now?: () => number;
  /**
   * E-Mail-Versand. Standard: Resend-Mailer aus `RESEND_API_KEY`,
   * `null`, wenn kein Key gesetzt ist (Reset-Mails dann 503).
   */
  mailer?: SendEmail | null;
  rateLimit?: {
    /** Allgemeine API-Limit pro IP (Anzahl). Standard: 60. */
    apiPerMin?: number;
    /** Login-Versuche pro Konto (Anzahl). Standard: 10. */
    loginLimit?: number;
    /** Login-Fensterlänge (ms). Standard: 15 Min. */
    loginWindowMs?: number;
    /** Reset-Anfragen pro IP+Konto (Anzahl). Standard: 3. */
    resetRequestLimit?: number;
    /** Reset-Anfrage-Fensterlänge (ms). Standard: 15 Min. */
    resetRequestWindowMs?: number;
  };
}

/* ----------------------------- Konstanten ----------------------------- */

export const DAY_MS = 86_400_000;
/** Nach Ablauf bleibt die Party noch 30 Tage lesbar, dann wird sie gelöscht. */
export const GRACE_MS = 30 * DAY_MS;
/** Maximale Teilnehmerzahl pro Party. */
export const MAX_PARTICIPANTS = 100;
/** Gültigkeitsdauer einer Login-Session (12 h). */
export const SESSION_TTL_MS = 12 * 3_600_000;
/** Gültigkeitsdauer eines Reset-Tokens (15 Min). */
export const RESET_TOKEN_TTL_MS = 15 * 60_000;
/** Gültigkeitsdauer eines E-Mail-Bestätigungs-Tokens (30 Min). */
export const CONFIRM_TOKEN_TTL_MS = 30 * 60_000;
/** Brute-Force-Schutz: max. 10 Login-Versuche pro 15 Min. pro Konto. */
export const LOGIN_LIMIT = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;
/** Brute-Force-Schutz: max. 3 Reset-Anfragen pro 15 Min. pro IP+Konto. */
export const RESET_REQUEST_LIMIT = 3;
export const RESET_REQUEST_WINDOW_MS = 15 * 60_000;
/** Allgemeine API-Limits pro IP. */
export const API_PER_MIN = 60;
export const API_WINDOW_MS = 60_000;
/** PBKDF2-Iterationen (OWASP-Empfehlung für PBKDF2-SHA256). */
// Hinweis: Cloudflare Workers unterstützt maximal 100.000 PBKDF2-Iterationen (WebCrypto-Limit).
export const PBKDF2_ITERATIONS = 100_000;

export const KV_PARTY_PREFIX = 'party:';
export const KV_USER_PREFIX = 'user:';
export const KV_SESSION_PREFIX = 'session:';
export const KV_RESET_PREFIX = 'reset:';
export const KV_CONFIRM_PREFIX = 'confirm:';
export const KV_RL_PREFIX = 'rl:';

/**
 * UUID v4 (groß-/kleinschreibungs-unabhängig). Party-, Teilnehmer- und
 * Konto-IDs sind immer UUIDs; die Prüfung verhindert zudem KV-Key-Injection
 * (die ID wird als Teil des KV-Keys verwendet).
 */
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Token-Format (Session-/Reset-/Teilnehmer-Tokens): 64 hex-Zeichen. */
export const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Benutzername: klein, 3–32 Zeichen, Buchstaben/Ziffern/. _ - (kein_leitend). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

/** Einfache E-Mail-Plausibilisierung (keine vollständige RFC-Prüfung). */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
