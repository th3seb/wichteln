/**
 * API-Client für die Party-API (Cloudflare Worker).
 *
 * Die App ist rein statisch (GitHub Pages / LAN) und spricht die Party-API
 * über HTTPS. Der Session-Token wird in localStorage gehalten (12 h Gültig-
 * keit, serverseitig in KV). Teilnehmer:innen brauchen KEINEN Login – sie
 * arbeiten nur über die Endpunkte, die keinen Session-Token verlangen.
 *
 * Der Basis-URL wird über VITE_API_BASE überschrieben; Standardwerte:
 *  - App auf wichteln.th3seb.com / *.th3seb.com → https://wichteln-api.th3seb.com
 *  - sonst (LAN, localhost) → http://localhost:8787 (wrangler dev)
 */

/* --------------------------------- Typen --------------------------------- */

/** Öffentlicher Teilnehmer-Eintrag (ohne persönlichen Token). */
export interface PublicParticipant {
  pid: string;
  name: string;
  noteToken?: string;
  joinedAt: number;
  updatedAt: number;
}

/** Vollständiger Eintrag (mit Token) – nur an den Teilnehmer selbst. */
export interface FullParticipant extends PublicParticipant {
  token: string;
}

/** Öffentliche Party-Ansicht (wie von GET/PATCH/START geliefert). */
export interface PublicParty {
  id: string;
  title: string;
  ownerId: string;
  createdAt: number;
  expiresAt: number;
  expired: boolean;
  version: number;
  started: boolean;
  startedAt: number | null;
  assignment: Record<string, string> | null;
  participants: PublicParticipant[];
}

/**
 * GET /api/parties/:id – optional mit `me`, wenn participantToken mitgegeben.
 * `myRecipientPid` enthält NUR den eigenen Zuteilungs-Eintrag (wem man
 * schenkt) – die volle `assignment`-Tabelle liefert der Server ausschließlich
 * an den Party-Besitzer.
 */
export interface GetPartyResult extends PublicParty {
  me?: FullParticipant;
  myRecipientPid?: string | null;
}

/** Login-Antwort; der Token ist der einzige Nachweis der Sitzung. */
export interface SessionInfo {
  token: string;
  expiresAt: number;
  username: string;
  accountId: string;
  /**
   * `true`, wenn das Konto keine E-Mail hat oder diese bereits über den
   * Bestätigungslink verifiziert wurde. Fehlend bei älteren Antworten.
   */
  emailConfirmed?: boolean;
}

export interface CreatedParty {
  id: string;
  title: string;
  createdAt: number;
  expiresAt: number;
}

/** Fehler der Party-API (deutsche Meldungen vom Server). */
export class ApiError extends Error {
  constructor(
    /** HTTP-Status; 0 = Netzwerkfehler (Server nicht erreichbar). */
    public readonly status: number,
    message: string,
    /** Bei 429: Sekunden bis zum erneuten Versuch (falls angegeben). */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/* ------------------------------- Basis-URL ------------------------------- */

/** Ermittelt die API-Basis-URL (mit VITE_API_BASE-Override). */
export function getApiBase(): string {
  const override = import.meta.env.VITE_API_BASE;
  if (override && override.trim() !== '') {
    return override.trim().replace(/\/+$/, '');
  }
  try {
    const host = window.location.host;
    if (host === 'wichteln.th3seb.com' || host === 'th3seb.github.io' || /\.th3seb\.com$/.test(host)) {
      return 'https://wichteln-api.th3seb.com';
    }
  } catch {
    // Testumgebung (Node) ohne window – Fallback unten.
  }
  return 'http://localhost:8787';
}

/* ------------------------------ Kern-Aufrufe ----------------------------- */

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  sessionToken?: string;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.sessionToken) headers.Authorization = `Bearer ${options.sessionToken}`;

  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Party-Server nicht erreichbar. Bitte Internetverbindung prüfen.');
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Nicht-JSON-Antwort – wird unten als generischer Fehler behandelt.
  }

  if (!response.ok) {
    const error = (data as { error?: string } | null)?.error;
    const retryAfter = (data as { retryAfterSeconds?: number } | null)?.retryAfterSeconds;
    throw new ApiError(
      response.status,
      error ?? `Fehler (${response.status}) beim Aufruf des Party-Servers.`,
      retryAfter,
    );
  }
  return data as T;
}

/* ----------------------------- Session-Speicher --------------------------- */

const SESSION_KEY = 'wichtel.session.v1';

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // localStorage blockiert (z. B. Privacy-Mode) – kein Session-Persist.
  }
  return null;
}

/** Speichert die aktuelle Sitzung (Login-Antwort) in localStorage. */
export function saveSession(session: SessionInfo): void {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // Speicher voll o. ä. – Sitzung bleibt nur im Arbeitsspeicher.
    }
  }
}

/** Liest die gespeicherte Sitzung; null, wenn keine oder abgelaufen. */
export function loadSession(): SessionInfo | null {
  const storage = getStorage();
  if (!storage) return null;
  const raw = storage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as SessionInfo;
    if (typeof session.token !== 'string' || session.token.length === 0) return null;
    if (Date.now() > session.expiresAt) {
      storage.removeItem(SESSION_KEY);
      return null;
    }
    return session;
  } catch {
    storage.removeItem(SESSION_KEY);
    return null;
  }
}

/** Entfernt die gespeicherte Sitzung (Logout / Abmeldung). */
export function clearSession(): void {
  const storage = getStorage();
  if (storage) storage.removeItem(SESSION_KEY);
}

/* ------------------------------- Konto/Auth ------------------------------ */

export interface RegisteredAccount {
  id: string;
  username: string;
}

/**
 * Erzeugt ein neues Admin-Konto.
 * @param email optional – nötig nur für den Passwort-Reset per E-Mail.
 */
export function registerAccount(username: string, password: string, email?: string): Promise<RegisteredAccount> {
  return request<RegisteredAccount>('/api/accounts', {
    body: { username, password, ...(email !== undefined && email !== '' ? { email } : {}) },
  });
}

/** Meldet an und liefert die Session (12 h gültig). */
export function login(username: string, password: string): Promise<SessionInfo> {
  return request<SessionInfo>('/api/auth/login', { body: { username, password } });
}

/** Beendet die Sitzung serverseitig. */
export async function logout(sessionToken: string): Promise<void> {
  await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', sessionToken });
}

/**
 * Fordert eine Reset-Mail an. Antwortet immer mit `sent: true` (auch für
 * unbekannte Benutzernamen), damit keine Konten abfragbar sind.
 * @throws ApiError(503), wenn der Server keinen E-Mail-Versand konfiguriert hat.
 */
export function requestPasswordReset(username: string): Promise<{ sent: boolean }> {
  return request<{ sent: boolean }>('/api/auth/reset-request', { body: { username } });
}

/** Setzt das Passwort mit einem gültigen Reset-Token. */
export function resetPassword(token: string, newPassword: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/auth/reset', { body: { token, password: newPassword } });
}

/** Bestätigt die E-Mail-Adresse mit einem gültigen Bestätigungs-Token. */
export function confirmEmail(token: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/auth/confirm', { body: { token } });
}

/* --------------------------------- Parties ------------------------------- */

/** Erzeugt eine Party (nur mit Session; `expiresDays` 1–365, Default 30). */
export function createParty(
  sessionToken: string,
  title?: string,
  expiresDays?: number,
): Promise<CreatedParty> {
  return request<CreatedParty>('/api/parties', {
    body: { ...(title !== undefined ? { title } : {}), ...(expiresDays !== undefined ? { expiresDays } : {}) },
    sessionToken,
  });
}

/**
 * Liest eine Party. Mit `participantToken` (64 hex) liefert der Server
 * zusätzlich `me` = den vollständigen Eintrag dieses Teilnehmers.
 * Mit `sessionToken` offenbart der Server die Zuteilungstabelle, wenn die
 * Session dem Party-Besitzer gehört (Admin-Ansicht) – ansonsten bleibt
 * `assignment: null`.
 */
export function getParty(
  partyId: string,
  participantToken?: string,
  sessionToken?: string,
): Promise<GetPartyResult> {
  const query = participantToken !== undefined ? `?participantToken=${encodeURIComponent(participantToken)}` : '';
  return request<GetPartyResult>(`/api/parties/${encodeURIComponent(partyId)}${query}`, { sessionToken });
}

/**
 * Tritt einer Party bei (ohne Login!). `pid` ist optional – bei
 * Wiederholungen mit gleichem `pid` wird der eigene Eintrag aktualisiert
 * (Idempotenz), andernfalls wird ein neuer erstellt.
 */
export function joinParty(
  partyId: string,
  name: string,
  noteToken?: string,
  pid?: string,
): Promise<{ participant: FullParticipant }> {
  return request<{ participant: FullParticipant }>(`/api/parties/${encodeURIComponent(partyId)}/join`, {
    body: {
      name,
      ...(noteToken !== undefined ? { noteToken } : {}),
      ...(pid !== undefined ? { pid } : {}),
    },
  });
}

/**
 * Aktualisiert den eigenen Eintrag (Name nur vor Start der Ziehung).
 * `noteToken` undefined = keine Änderung, `''` = Notiz löschen.
 */
export function updateParticipant(
  partyId: string,
  pid: string,
  token: string,
  fields: { name?: string; noteToken?: string },
): Promise<{ participant: FullParticipant }> {
  return request<{ participant: FullParticipant }>(
    `/api/parties/${encodeURIComponent(partyId)}/participants/${encodeURIComponent(pid)}`,
    {
      method: 'PUT',
      body: { token, ...(fields.name !== undefined ? { name: fields.name } : {}), ...(fields.noteToken !== undefined ? { noteToken: fields.noteToken } : {}) },
    },
  );
}

/** Ändert Titel und/oder Laufzeit einer Party (nur Besitzer). */
export function updateParty(
  sessionToken: string,
  partyId: string,
  fields: { title?: string; expiresDays?: number },
): Promise<PublicParty> {
  return request<PublicParty>(`/api/parties/${encodeURIComponent(partyId)}`, {
    method: 'PATCH',
    body: fields,
    sessionToken,
  });
}

/**
 * Startet die Ziehung (nur Besitzer). Die Zuteilung wird clientseitig mit
 * drawWichtel erzeugt und hier nur validiert + gespeichert.
 */
export function startParty(
  sessionToken: string,
  partyId: string,
  assignment: Record<string, string>,
): Promise<PublicParty> {
  return request<PublicParty>(`/api/parties/${encodeURIComponent(partyId)}/admin/start`, {
    body: { assignment },
    sessionToken,
  });
}

/** Löscht die Party endgültig (nur Besitzer). */
export function deleteParty(sessionToken: string, partyId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/parties/${encodeURIComponent(partyId)}`, {
    method: 'DELETE',
    sessionToken,
  });
}

/* ------------------------- Party-Identität im Speicher ------------------- */

/** Schlüssel für den Party-Key (Verschlüsselung der Notizen), pro Party. */
export function partyKeyStorageId(partyId: string): string {
  return `wichtel.partykey:${partyId}`;
}

/** Liest den Party-Key dieses Geräts (bei Party-Erzeugung gespeichert). */
export function loadPartyKey(partyId: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  const key = storage.getItem(partyKeyStorageId(partyId));
  return key !== null && key !== '' ? key : null;
}

/** Speichert den Party-Key dieses Geräts. */
export function savePartyKey(partyId: string, key: string): void {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(partyKeyStorageId(partyId), key);
    } catch {
      // Ignorieren – Key bleibt in der URL.
    }
  }
}

export interface ParticipantIdentity {
  pid: string;
  token: string;
  name: string;
}

/** Speicher-ID der eigenen Teilnehmer-Identität, pro Party. */
export function participantStorageId(partyId: string): string {
  return `wichtel.participant:${partyId}`;
}

/** Liest die eigene Identität (pid + Token) für diese Party. */
export function loadParticipantIdentity(partyId: string): ParticipantIdentity | null {
  const storage = getStorage();
  if (!storage) return null;
  const raw = storage.getItem(participantStorageId(partyId));
  if (!raw) return null;
  try {
    const identity = JSON.parse(raw) as ParticipantIdentity;
    if (
      typeof identity.pid !== 'string' ||
      identity.pid.length === 0 ||
      typeof identity.token !== 'string' ||
      identity.token.length === 0
    ) {
      return null;
    }
    return { pid: identity.pid, token: identity.token, name: identity.name ?? '' };
  } catch {
    return null;
  }
}

/** Speichert die eigene Identität (nach Beitritt / Update). */
export function saveParticipantIdentity(partyId: string, identity: ParticipantIdentity): void {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(participantStorageId(partyId), JSON.stringify(identity));
    } catch {
      // Ignorieren – Identität bleibt im persönlichen Link.
    }
  }
}

/** Löscht die eigene Identität (z. B. „Neu beitreten"). */
export function clearParticipantIdentity(partyId: string): void {
  const storage = getStorage();
  if (storage) storage.removeItem(participantStorageId(partyId));
}
