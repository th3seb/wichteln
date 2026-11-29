import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  clearParticipantIdentity,
  clearSession,
  createParty,
  deleteParty,
  getApiBase,
  getParty,
  joinParty,
  loadPartyKey,
  loadParticipantIdentity,
  loadSession,
  login,
  logout,
  partyKeyStorageId,
  participantStorageId,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  savePartyKey,
  saveParticipantIdentity,
  saveSession,
  startParty,
  updateParticipant,
  updateParty,
} from '../api';
import type { SessionInfo } from '../api';

/* ------------------------- localStorage-Double (Node) --------------------- */

/**
 * Die App-Tests laufen in Node ohne DOM. localStorage wird pro Test durch
 * eine In-Memory-Version ersetzt und danach wiederhergestellt.
 */
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let backing = new Map<string, string>();

function installFakeLocalStorage(): void {
  backing = new Map();
  const fake = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, String(v));
    },
    removeItem: (k: string) => {
      backing.delete(k);
    },
    clear: () => {
      backing.clear();
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: fake,
    configurable: true,
    writable: true,
  });
}

function restoreLocalStorage(): void {
  if (originalStorage !== undefined) {
    Object.defineProperty(globalThis, 'localStorage', originalStorage);
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

/** Simuliert ein nicht verfügbares localStorage (Getter wirft). */
function installBrokenLocalStorage(): void {
  Object.defineProperty(globalThis, 'localStorage', {
    get() {
      throw new ReferenceError('localStorage ist nicht verfügbar');
    },
    configurable: true,
  });
}

/* ------------------------------- Fetch-Double ----------------------------- */

interface Call {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body: unknown;
}

let recorded: Call[] = [];

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch(handler: (call: Call) => Response | Promise<Response>): void {
  const fake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = { ...((init?.headers as Record<string, string> | undefined) ?? {}) };
    let body: unknown;
    if (init?.body !== undefined) {
      try {
        body = JSON.parse(init.body as string);
      } catch {
        body = init.body;
      }
    }
    const call: Call = { url, method: init?.method, headers, body };
    recorded.push(call);
    return handler(call);
  });
  vi.stubGlobal('fetch', fake);
}

beforeEach(() => {
  installFakeLocalStorage();
  recorded = [];
});

afterEach(() => {
  restoreLocalStorage();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/* -------------------------------- Basis-URL ------------------------------- */

describe('getApiBase()', () => {
  it('nutzt VITE_API_BASE als Override (ohne Slash am Ende)', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.test.example.com/');
    expect(getApiBase()).toBe('https://api.test.example.com');
  });

  it('ignoriert ein VITE_API_BASE, das nur Leerzeichen enthält', () => {
    vi.stubEnv('VITE_API_BASE', '   ');
    expect(getApiBase()).toBe('http://localhost:8787');
  });

  it('nutzt für die App-Domains die th3seb-API', () => {
    for (const host of ['wichteln.th3seb.com', 'th3seb.github.io', 'www.th3seb.com']) {
      vi.stubGlobal('window', { location: { host } });
      expect(getApiBase()).toBe('https://wichteln-api.th3seb.com');
    }
  });

  it('nutzt für LAN/localhost-Hosts den lokalen Dev-Server', () => {
    vi.stubGlobal('window', { location: { host: '192.168.1.114' } });
    expect(getApiBase()).toBe('http://localhost:8787');
    vi.stubGlobal('window', { location: { host: 'localhost:5173' } });
    expect(getApiBase()).toBe('http://localhost:8787');
  });

  it('fällt ohne window (Node) auf den Dev-Server zurück', () => {
    expect(getApiBase()).toBe('http://localhost:8787');
  });
});

/* ----------------------------- Session-Speicher ---------------------------- */

describe('Session-Speicher (localStorage)', () => {
  const session: SessionInfo = {
    token: 'tok-123',
    expiresAt: Date.now() + 3_600_000,
    username: 'hans',
    accountId: 'acc-1',
  };

  it('speichert und liest die Session zurück', () => {
    saveSession(session);
    expect(loadSession()).toEqual(session);
  });

  it('liefert null, wenn keine Session gespeichert ist', () => {
    expect(loadSession()).toBeNull();
  });

  it('verwirft eine abgelaufene Session und entfernt sie', () => {
    saveSession({ ...session, expiresAt: Date.now() - 1000 });
    expect(loadSession()).toBeNull();
    expect(backing.has('wichtel.session.v1')).toBe(false);
  });

  it('verwirft eine kaputte (nicht-JSON) Session und entfernt sie', () => {
    backing.set('wichtel.session.v1', '{ kaputt');
    expect(loadSession()).toBeNull();
    expect(backing.has('wichtel.session.v1')).toBe(false);
  });

  it('verwirft eine Session ohne Token', () => {
    backing.set('wichtel.session.v1', JSON.stringify({ ...session, token: '' }));
    expect(loadSession()).toBeNull();
  });

  it('clearSession entfernt die gespeicherte Session', () => {
    saveSession(session);
    clearSession();
    expect(loadSession()).toBeNull();
    expect(backing.has('wichtel.session.v1')).toBe(false);
  });

  it('arbeitet ohne verfügbares localStorage ohne Fehler', () => {
    installBrokenLocalStorage();
    expect(() => saveSession(session)).not.toThrow();
    expect(loadSession()).toBeNull();
    expect(() => clearSession()).not.toThrow();
    expect(() => savePartyKey('p', 'k')).not.toThrow();
    expect(loadPartyKey('p')).toBeNull();
  });
});

/* ----------------------------- Party-Key & Identität ----------------------- */

describe('Party-Key & Teilnehmer-Identität im Speicher', () => {
  const partyId = '123e4567-e89b-42d3-a456-426614174000';

  it('Speicher-IDs sind pro Party eindeutig', () => {
    expect(partyKeyStorageId(partyId)).toBe(`wichtel.partykey:${partyId}`);
    expect(participantStorageId(partyId)).toBe(`wichtel.participant:${partyId}`);
    expect(partyKeyStorageId('andere-party')).not.toBe(partyKeyStorageId(partyId));
    expect(participantStorageId('andere-party')).not.toBe(participantStorageId(partyId));
  });

  it('Party-Key speichern und laden (nur die eigene Party)', () => {
    savePartyKey(partyId, 'd'.repeat(64));
    expect(loadPartyKey(partyId)).toBe('d'.repeat(64));
    expect(loadPartyKey('andere-party')).toBeNull();
  });

  it('Teilnehmer-Identität speichern und laden', () => {
    saveParticipantIdentity(partyId, { pid: 'p1', token: 't1', name: 'Anna' });
    expect(loadParticipantIdentity(partyId)).toEqual({ pid: 'p1', token: 't1', name: 'Anna' });
    expect(loadParticipantIdentity('andere-party')).toBeNull();
  });

  it('verwirft eine Identität ohne pid oder token', () => {
    backing.set(`wichtel.participant:${partyId}`, JSON.stringify({ pid: '', token: 't1' }));
    expect(loadParticipantIdentity(partyId)).toBeNull();
    backing.set(`wichtel.participant:${partyId}`, JSON.stringify({ pid: 'p1', token: '' }));
    expect(loadParticipantIdentity(partyId)).toBeNull();
  });

  it('clearParticipantIdentity entfernt die Identität', () => {
    saveParticipantIdentity(partyId, { pid: 'p1', token: 't1', name: 'Anna' });
    clearParticipantIdentity(partyId);
    expect(loadParticipantIdentity(partyId)).toBeNull();
  });
});

/* --------------------------- Konto & Auth-Endpunkte ------------------------ */

describe('Konto & Auth-Endpunkte', () => {
  it('registerAccount sendet username, password und optionale E-Mail', async () => {
    installFetch(() => jsonResponse({ id: 'acc-1', username: 'hans' }));
    const result = await registerAccount('hans', 'geheim123', 'hans@example.com');
    expect(result).toEqual({ id: 'acc-1', username: 'hans' });
    const call = recorded[0];
    expect(call.url.endsWith('/api/accounts')).toBe(true);
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ username: 'hans', password: 'geheim123', email: 'hans@example.com' });
    expect(call.headers['Content-Type']).toBe('application/json');
  });

  it('registerAccount lässt die E-Mail weg, wenn keine angegeben ist', async () => {
    installFetch(() => jsonResponse({ id: 'acc-1', username: 'hans' }));
    await registerAccount('hans', 'geheim123');
    expect(recorded[0].body).toEqual({ username: 'hans', password: 'geheim123' });
    expect(recorded[0].body).not.toHaveProperty('email');
  });

  it('login sendet die Zugangsdaten und liefert die Session', async () => {
    const session: SessionInfo = {
      token: 'tok',
      expiresAt: Date.now() + 3_600_000,
      username: 'hans',
      accountId: 'acc-1',
    };
    installFetch(() => jsonResponse(session));
    await expect(login('hans', 'geheim123')).resolves.toEqual(session);
    expect(recorded[0].url.endsWith('/api/auth/login')).toBe(true);
    expect(recorded[0].body).toEqual({ username: 'hans', password: 'geheim123' });
  });

  it('logout sendet den Session-Token im Authorization-Header', async () => {
    installFetch(() => jsonResponse({ ok: true }));
    await expect(logout('tok-123')).resolves.toBeUndefined();
    const call = recorded[0];
    expect(call.url.endsWith('/api/auth/logout')).toBe(true);
    expect(call.method).toBe('POST');
    expect(call.headers.Authorization).toBe('Bearer tok-123');
  });

  it('requestPasswordReset ruft den Reset-Request-Endpunkt auf', async () => {
    installFetch(() => jsonResponse({ sent: true }));
    await expect(requestPasswordReset('hans')).resolves.toEqual({ sent: true });
    expect(recorded[0].url.endsWith('/api/auth/reset-request')).toBe(true);
    expect(recorded[0].body).toEqual({ username: 'hans' });
  });

  it('resetPassword sendet Token und neues Passwort', async () => {
    installFetch(() => jsonResponse({ ok: true }));
    const token = 'f'.repeat(64);
    await expect(resetPassword(token, 'neuespasswort')).resolves.toEqual({ ok: true });
    expect(recorded[0].url.endsWith('/api/auth/reset')).toBe(true);
    expect(recorded[0].body).toEqual({ token, password: 'neuespasswort' });
  });
});

/* ------------------------------- Fehlerbehandlung -------------------------- */

describe('Fehlerbehandlung (ApiError)', () => {
  it('übersetzt eine Fehlerantwort in ApiError mit Server-Meldung', async () => {
    installFetch(() => jsonResponse({ error: 'Ungültige Zugangsdaten.' }, 401));
    await expect(login('hans', 'falsch')).rejects.toMatchObject({
      status: 401,
      message: 'Ungültige Zugangsdaten.',
    });
  });

  it('übernimmt retryAfterSeconds bei 429', async () => {
    installFetch(() => jsonResponse({ error: 'Zu viele Anfragen.', retryAfterSeconds: 30 }, 429));
    const err = (await login('hans', 'pw').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.retryAfterSeconds).toBe(30);
  });

  it('meldet Netzwerkfehler als ApiError mit Status 0', async () => {
    installFetch(() => {
      throw new TypeError('fetch failed');
    });
    const err = (await login('hans', 'pw').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.message).toContain('nicht erreichbar');
  });

  it('behandelt nicht-JSON-Antworten auf Fehler', async () => {
    installFetch(() => new Response('Internal Server Error', { status: 500 }));
    const err = (await login('hans', 'pw').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(500);
    expect(err.message).toContain('500');
  });
});

/* -------------------------------- Party-Endpunkte --------------------------- */

describe('Party-Endpunkte', () => {
  const partyId = '123e4567-e89b-42d3-a456-426614174000';
  const participantToken = 'c'.repeat(64);

  it('createParty sendet Titel und Laufzeit mit Session-Token', async () => {
    installFetch(() => jsonResponse({ id: partyId, title: 'Büro', createdAt: 1, expiresAt: 2 }));
    await createParty('tok', 'Büro', 14);
    const call = recorded[0];
    expect(call.url.endsWith('/api/parties')).toBe(true);
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ title: 'Büro', expiresDays: 14 });
    expect(call.headers.Authorization).toBe('Bearer tok');
  });

  it('createParty lässt Titel und Laufzeit weg, wenn nicht angegeben', async () => {
    installFetch(() => jsonResponse({ id: partyId, title: 'Wichteln', createdAt: 1, expiresAt: 2 }));
    await createParty('tok');
    expect(recorded[0].body).toEqual({});
  });

  it('getParty ruft die Party per GET ab (ohne Teilnehmer-Token)', async () => {
    installFetch(() => jsonResponse({ id: partyId, participants: [] }));
    await getParty(partyId);
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}`)).toBe(true);
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
    expect(call.headers.Authorization).toBeUndefined();
  });

  it('getParty gibt den Teilnehmer-Token als Query-Parameter mit', async () => {
    installFetch(() => jsonResponse({ id: partyId, participants: [] }));
    await getParty(partyId, participantToken);
    expect(recorded[0].url.endsWith(`/api/parties/${partyId}?participantToken=${participantToken}`)).toBe(
      true,
    );
  });

  it('getParty übergibt das Session-Token als Bearer-Header (Admin-Ansicht)', async () => {
    installFetch(() => jsonResponse({ id: partyId, participants: [] }));
    await getParty(partyId, undefined, 'session-tok-123');
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}`)).toBe(true);
    expect(call.headers.Authorization).toBe('Bearer session-tok-123');
  });

  it('joinParty sendet Name, Notiz und ID (ohne Login)', async () => {
    installFetch(() =>
      jsonResponse({ participant: { pid: 'p1', token: participantToken, name: 'Anna' } }),
    );
    await joinParty(partyId, 'Anna', 'note-tok', 'p1');
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}/join`)).toBe(true);
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ name: 'Anna', noteToken: 'note-tok', pid: 'p1' });
    expect(call.headers.Authorization).toBeUndefined();
  });

  it('joinParty lässt optionale Felder weg', async () => {
    installFetch(() =>
      jsonResponse({ participant: { pid: 'p1', token: participantToken, name: 'Anna' } }),
    );
    await joinParty(partyId, 'Anna');
    expect(recorded[0].body).toEqual({ name: 'Anna' });
  });

  it('updateParticipant sendet Token und geänderte Felder per PUT', async () => {
    installFetch(() =>
      jsonResponse({ participant: { pid: 'p1', token: participantToken, name: 'Annika' } }),
    );
    await updateParticipant(partyId, 'p1', 'ptok', { name: 'Annika', noteToken: '' });
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}/participants/p1`)).toBe(true);
    expect(call.method).toBe('PUT');
    expect(call.body).toEqual({ token: 'ptok', name: 'Annika', noteToken: '' });
  });

  it('updateParticipant sendet nur den Token ohne geänderte Felder', async () => {
    installFetch(() =>
      jsonResponse({ participant: { pid: 'p1', token: participantToken, name: 'Anna' } }),
    );
    await updateParticipant(partyId, 'p1', 'ptok', {});
    expect(recorded[0].body).toEqual({ token: 'ptok' });
  });

  it('updateParty sendet Titel/Laufzeit per PATCH mit Session-Token', async () => {
    installFetch(() => jsonResponse({ id: partyId, started: false, participants: [] }));
    await updateParty('tok', partyId, { title: 'Neu', expiresDays: 7 });
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}`)).toBe(true);
    expect(call.method).toBe('PATCH');
    expect(call.body).toEqual({ title: 'Neu', expiresDays: 7 });
    expect(call.headers.Authorization).toBe('Bearer tok');
  });

  it('startParty sendet die Zuteilung mit Session-Token', async () => {
    const assignment = { a: 'b', b: 'c', c: 'a' };
    installFetch(() => jsonResponse({ id: partyId, started: true, assignment, participants: [] }));
    await startParty('tok', partyId, assignment);
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}/admin/start`)).toBe(true);
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ assignment });
    expect(call.headers.Authorization).toBe('Bearer tok');
  });

  it('deleteParty löscht per DELETE mit Session-Token', async () => {
    installFetch(() => jsonResponse({ deleted: true }));
    await expect(deleteParty('tok', partyId)).resolves.toEqual({ deleted: true });
    const call = recorded[0];
    expect(call.url.endsWith(`/api/parties/${partyId}`)).toBe(true);
    expect(call.method).toBe('DELETE');
    expect(call.headers.Authorization).toBe('Bearer tok');
  });
});
