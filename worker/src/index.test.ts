/**
 * End-to-End-Tests für die Worker-Routing-Schicht (worker.fetch).
 *
 * Nutzt das In-Memory-KV-Doppel mit injizierbarer Uhr und einen
 * Mock-Mailer, sodass das komplette Verhalten (Routing, Auth,
 * Rate-Limits, Ablauf/Grace-Periode, CORS) ohne Miniflare testbar ist.
 */

import { describe, expect, it } from 'vitest';

import { InMemoryKV } from './testing/inMemoryKV.js';
import { worker } from './index.js';
import {
  DAY_MS,
  GRACE_MS,
  SESSION_TTL_MS,
  TOKEN_RE,
  UUID_RE,
  type Env,
  type WorkerOptions,
} from './types.js';

const NOW = 1_700_000_000_000;
const BASE = 'http://wichteln-api.th3seb.com';

interface Mail {
  to: string;
  subject: string;
  html: string;
}

interface Harness {
  call: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<Response>;
  json: (res: Response) => Promise<Record<string, any>>;
  advance: (ms: number) => void;
  mails: Mail[];
  /** Registriert + loggt ein und liefert den Session-Token. */
  login: (username: string, password?: string) => Promise<string>;
  /** Legt eine Party an (Session nötig) und liefert id + expiresAt. */
  createParty: (token: string, body?: Record<string, unknown>) => Promise<{ id: string; expiresAt: number }>;
}

function makeHarness(opts: {
  apiPerMin?: number;
  loginLimit?: number;
  resetRequestLimit?: number;
  withMailer?: boolean;
} = {}): Harness {
  const kv = new InMemoryKV();
  let clockMs = NOW;
  const now = () => clockMs;
  kv.now = now;
  const withMailer = opts.withMailer ?? true;
  const env: Env = {
    PARTY_KV: kv,
    RESEND_API_KEY: withMailer ? 're_test_key' : undefined,
  };
  const mails: Mail[] = [];
  const options: WorkerOptions = {
    now,
    mailer: withMailer
      ? async (to, subject, html) => {
          mails.push({ to, subject, html });
        }
      : null,
    rateLimit: {
      // In den meisten Tests das globale Limit weit hochsetzen, damit
      // Testsuite-spezifische Limits isoliert geprüft werden können.
      apiPerMin: opts.apiPerMin ?? 1_000_000,
      loginLimit: opts.loginLimit ?? 1_000,
      resetRequestLimit: opts.resetRequestLimit ?? 1_000,
    },
  };

  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const requestInit: RequestInit = { method, headers };
    if (body !== undefined) {
      requestInit.headers = { 'Content-Type': 'application/json', ...headers };
      requestInit.body = JSON.stringify(body);
    }
    return worker.fetch(new Request(BASE + path, requestInit), env, {}, options);
  };

  const json = async (res: Response): Promise<Record<string, any>> =>
    (await res.json()) as Record<string, any>;

  const login = async (username: string, password = 'secret-pass-123'): Promise<string> => {
    const reg = await call('POST', '/api/accounts', { username, password });
    expect(reg.status, `Registerung ${username}`).toBe(201);
    const res = await call('POST', '/api/auth/login', { username, password });
    expect(res.status, `Login ${username}`).toBe(200);
    const data = await json(res);
    return data.token as string;
  };

  const createParty = async (
    token: string,
    body: Record<string, unknown> = {},
  ): Promise<{ id: string; expiresAt: number }> => {
    const res = await call('POST', '/api/parties', body, { Authorization: `Bearer ${token}` });
    expect(res.status, 'createParty').toBe(201);
    const data = await json(res);
    return { id: data.id as string, expiresAt: data.expiresAt as number };
  };

  return { call, json, advance: (ms) => (clockMs += ms), mails, login, createParty };
}

/** Liest den 64-hex-Token aus dem Reset-E-Mail-Body. */
function tokenFromMail(mail: Mail): string {
  const match = mail.html.match(/#\/reset\/([0-9a-f]{64})/);
  if (!match) throw new Error('Kein Reset-Token in E-Mail gefunden.');
  return match[1];
}

/** Liest den 64-hex-Token aus dem Bestätigungs-E-Mail-Body. */
function confirmTokenFromMail(mail: Mail): string {
  const match = mail.html.match(/#\/confirm\/([0-9a-f]{64})/);
  if (!match) throw new Error('Kein Bestätigungs-Token in E-Mail gefunden.');
  return match[1];
}

/** Findet die erste Mail, deren Betreff „Reset" enthält. */
function resetMail(mails: Mail[]): Mail {
  const found = mails.find((m) => m.subject.includes('Reset'));
  if (!found) throw new Error('Keine Reset-Mail gefunden.');
  return found;
}

/* ------------------------------- Basis/Routing ------------------------------- */

describe('Routing und Liveness', () => {
  it('GET /health → 200 (ohne Rate-Limit)', async () => {
    const h = makeHarness({ apiPerMin: 2 });
    for (let i = 0; i < 5; i++) {
      const res = await h.call('GET', '/health');
      expect(res.status).toBe(200);
      const data = await h.json(res);
      expect(data.ok).toBe(true);
      expect(data.service).toBe('wichteln-party-api');
    }
  });

  it('Wurzel → 200 mit Nutzungshinweis', async () => {
    const h = makeHarness();
    const res = await h.call('GET', '/');
    expect(res.status).toBe(200);
    expect((await h.json(res)).health).toBe('/health');
  });

  it('unbekannter Pfad → 404', async () => {
    const h = makeHarness();
    const res = await h.call('GET', '/api/xyz');
    expect(res.status).toBe(404);
  });

  it('falsche Methode → 405 mit allowedMethods', async () => {
    const h = makeHarness();
    const res = await h.call('GET', '/api/accounts');
    expect(res.status).toBe(405);
    const data = await h.json(res);
    expect(data.allowedMethods).toBe('POST');
  });
});

/* --------------------------------- CORS --------------------------------- */

describe('CORS', () => {
  it('erlaubter Origin wird echoed (Production-Domain)', async () => {
    const h = makeHarness();
    const res = await h.call('GET', '/health', undefined, {
      Origin: 'https://wichteln.th3seb.com',
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://wichteln.th3seb.com');
  });

  it('localhost und LAN-Origin sind erlaubt', async () => {
    const h = makeHarness();
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://192.168.1.50:5173']) {
      const res = await h.call('GET', '/health', undefined, { Origin: origin });
      expect(res.headers.get('Access-Control-Allow-Origin'), origin).toBe(origin);
    }
  });

  it('nicht erlaubter Origin bekommt keinen CORS-Header', async () => {
    const h = makeHarness();
    const res = await h.call('GET', '/health', undefined, { Origin: 'https://evil.example.com' });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('OPTIONS-Preflight → 204 mit CORS-Headern', async () => {
    const h = makeHarness();
    const res = await h.call('OPTIONS', '/api/parties', undefined, {
      Origin: 'https://wichteln.th3seb.com',
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://wichteln.th3seb.com');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });
});

/* ------------------------------- Registrierung ------------------------------- */

describe('POST /api/accounts (Registrierung)', () => {
  it('201 mit UUID-ID und normalisiertem Benutzernamen', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/accounts', {
      username: 'Alice',
      password: 'secret-pass-123',
    });
    expect(res.status).toBe(201);
    const data = await h.json(res);
    expect(data.id).toMatch(UUID_RE);
    expect(data.username).toBe('alice');
    expect(Object.keys(data).sort()).toEqual(['id', 'username']); // kein Hash, kein E-Mail-Field-Leak
  });

  it('ohne E-Mail möglich (optional)', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/accounts', {
      username: 'bob',
      password: 'secret-pass-123',
    });
    expect(res.status).toBe(201);
  });

  it('fehlendes/zu kurzes Passwort → 400', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/accounts', { password: 'secret-pass-123' })).status).toBe(400);
    expect((await h.call('POST', '/api/accounts', { username: 'carl', password: 'kurz' })).status).toBe(400);
  });

  it('ungültiger Benutzername → 400', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/accounts', { username: 'ab', password: 'secret-pass-123' })).status).toBe(400);
    expect(
      (await h.call('POST', '/api/accounts', { username: 'mit leeren  leer', password: 'secret-pass-123' })).status,
    ).toBe(400);
  });

  it('ungültige E-Mail → 400', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/accounts', {
      username: 'dora',
      password: 'secret-pass-123',
      email: 'keine-email',
    });
    expect(res.status).toBe(400);
  });

  it('doppelter Benutzername → 409', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/accounts', { username: 'erin', password: 'secret-pass-123' })).status).toBe(201);
    expect((await h.call('POST', '/api/accounts', { username: 'Erin', password: 'other-pass-123' })).status).toBe(409);
  });
});

/* ---------------------------------- Login --------------------------------- */

describe('POST /api/auth/login + logout', () => {
  it('erfolgreicher Login → 64-hex-Token + accountId', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/accounts', { username: 'frank', password: 'secret-pass-123' });
    expect(res.status).toBe(201);
    const login = await h.call('POST', '/api/auth/login', { username: 'frank', password: 'secret-pass-123' });
    expect(login.status).toBe(200);
    const data = await h.json(login);
    expect(data.token).toMatch(TOKEN_RE);
    expect(data.accountId).toMatch(UUID_RE);
    expect(data.username).toBe('frank');
  });

  it('Login ist benutzernamen-unabhängig (Normalisierung)', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', { username: 'Greta', password: 'secret-pass-123' });
    const res = await h.call('POST', '/api/auth/login', { username: 'greta', password: 'secret-pass-123' });
    expect(res.status).toBe(200);
  });

  it('falsches Passwort / unbekanntes Konto → 401', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', { username: 'hank', password: 'secret-pass-123' });
    expect((await h.call('POST', '/api/auth/login', { username: 'hank', password: 'falsch-12345' })).status).toBe(401);
    expect((await h.call('POST', '/api/auth/login', { username: 'nobody', password: 'falsch-12345' })).status).toBe(401);
  });

  it('Brute-Force-Sperre: nach Limit → 429 mit retryAfterSeconds', async () => {
    const h = makeHarness({ loginLimit: 3 });
    await h.call('POST', '/api/accounts', { username: 'ivan', password: 'secret-pass-123' });
    for (let i = 0; i < 3; i++) {
      const res = await h.call('POST', '/api/auth/login', { username: 'ivan', password: 'falsch-12345' });
      expect(res.status, `Versuch ${i + 1}`).toBe(401);
    }
    const res = await h.call('POST', '/api/auth/login', { username: 'ivan', password: 'secret-pass-123' });
    expect(res.status).toBe(429);
    const data = await h.json(res);
    expect(data.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('Sperre verfällt nach Fensterende', async () => {
    const h = makeHarness({ loginLimit: 2 });
    await h.call('POST', '/api/accounts', { username: 'judy', password: 'secret-pass-123' });
    await h.call('POST', '/api/auth/login', { username: 'judy', password: 'falsch-12345' });
    await h.call('POST', '/api/auth/login', { username: 'judy', password: 'falsch-12345' });
    expect((await h.call('POST', '/api/auth/login', { username: 'judy', password: 'secret-pass-123' })).status).toBe(429);
    h.advance(15 * 60_000 + 1000);
    expect((await h.call('POST', '/api/auth/login', { username: 'judy', password: 'secret-pass-123' })).status).toBe(200);
  });

  it('Logout beendet die Session; ohne Token → 401', async () => {
    const h = makeHarness();
    const token = await h.login('kate');
    expect((await h.call('POST', '/api/auth/logout')).status).toBe(401);
    const out = await h.call('POST', '/api/auth/logout', undefined, { Authorization: `Bearer ${token}` });
    expect(out.status).toBe(200);
    const party = await h.call('POST', '/api/parties', {}, { Authorization: `Bearer ${token}` });
    expect(party.status).toBe(401);
  });

  it('abgelaufene Session (12 h) → 401', async () => {
    const h = makeHarness();
    const token = await h.login('liam');
    h.advance(SESSION_TTL_MS + 1000);
    const res = await h.call('POST', '/api/parties', {}, { Authorization: `Bearer ${token}` });
    expect(res.status).toBe(401);
  });

  it('fälschbarer/gültiges Format, aber unbekannter Token → 401', async () => {
    const h = makeHarness();
    const fake = 'a'.repeat(64);
    const res = await h.call('POST', '/api/parties', {}, { Authorization: `Bearer ${fake}` });
    expect(res.status).toBe(401);
  });
});

/* ------------------------------ Reset-Flow ------------------------------ */

describe('Passwort-Reset (reset-request + reset)', () => {
  it('kompletter Flow: Mail → Token → neues Passwort → Login', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', {
      username: 'mona',
      password: 'old-pass-12345',
      email: 'mona@example.com',
    });

    const req = await h.call('POST', '/api/auth/reset-request', { username: 'mona' });
    expect(req.status).toBe(200);
    expect(await h.json(req)).toEqual({ sent: true });
    // Registrierung mit E-Mail sendet zusätzlich eine Bestätigungs-Mail.
    expect(h.mails).toHaveLength(2);
    const mail = resetMail(h.mails);
    expect(mail.to).toBe('mona@example.com');

    const token = tokenFromMail(mail);

    // Altes Passwort funktioniert noch, Reset mit gültigem Token.
    const reset = await h.call('POST', '/api/auth/reset', {
      token,
      password: 'new-pass-12345',
    });
    expect(reset.status).toBe(200);
    expect(await h.json(reset)).toEqual({ ok: true });

    // Token ist einweg: zweite Nutzung → 400.
    const again = await h.call('POST', '/api/auth/reset', { token, password: 'new-pass-12345' });
    expect(again.status).toBe(400);

    // Neues Passwort akzeptiert, altes abgelehnt.
    expect((await h.call('POST', '/api/auth/login', { username: 'mona', password: 'new-pass-12345' })).status).toBe(200);
    expect((await h.call('POST', '/api/auth/login', { username: 'mona', password: 'old-pass-12345' })).status).toBe(401);
  });

  it('Reset-Token verliert nach 15 Min seine Gültigkeit', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', {
      username: 'nina',
      password: 'old-pass-12345',
      email: 'nina@example.com',
    });
    await h.call('POST', '/api/auth/reset-request', { username: 'nina' });
    const token = tokenFromMail(resetMail(h.mails));
    h.advance(15 * 60_000 + 1000);
    const res = await h.call('POST', '/api/auth/reset', { token, password: 'new-pass-12345' });
    expect(res.status).toBe(400);
  });

  it('unbekannter Benutzername: Antwort identisch (keine Enumeration), keine Mail', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/auth/reset-request', { username: 'ghost' });
    expect(res.status).toBe(200);
    expect(await h.json(res)).toEqual({ sent: true });
    expect(h.mails).toHaveLength(0);
  });

  it('ohne Mailer (kein API-Key) → 503', async () => {
    const h = makeHarness({ withMailer: false });
    const res = await h.call('POST', '/api/auth/reset-request', { username: 'mona' });
    expect(res.status).toBe(503);
  });

  it('Reset-Spam-Schutz: nach Limit → 429', async () => {
    const h = makeHarness({ resetRequestLimit: 2 });
    await h.call('POST', '/api/accounts', {
      username: 'oskar',
      password: 'old-pass-12345',
      email: 'oskar@example.com',
    });
    expect((await h.call('POST', '/api/auth/reset-request', { username: 'oskar' })).status).toBe(200);
    expect((await h.call('POST', '/api/auth/reset-request', { username: 'oskar' })).status).toBe(200);
    const res = await h.call('POST', '/api/auth/reset-request', { username: 'oskar' });
    expect(res.status).toBe(429);
  });

  it('fehlende Felder → 400', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/auth/reset-request', {})).status).toBe(400);
    expect((await h.call('POST', '/api/auth/reset', { password: 'new-pass-12345' })).status).toBe(400);
    expect((await h.call('POST', '/api/auth/reset', { token: 'x'.repeat(64), password: 'kurz' })).status).toBe(400);
  });
});

/* ---------------------------- E-Mail-Bestätigung ---------------------------- */

describe('E-Mail-Bestätigung (confirm)', () => {
  it('Registrierung mit E-Mail sendet Bestätigungs-Link; Flow bestätigt das Konto', async () => {
    const h = makeHarness();
    const res = await h.call('POST', '/api/accounts', {
      username: 'clara',
      password: 'secret-pass-123',
      email: 'clara@example.com',
    });
    expect(res.status).toBe(201);
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0].to).toBe('clara@example.com');
    expect(h.mails[0].html).toContain('#/confirm/');

    // Vor der Bestätigung: Login meldet emailConfirmed=false.
    const loginData = await h.json(
      await h.call('POST', '/api/auth/login', { username: 'clara', password: 'secret-pass-123' }),
    );
    expect(loginData.emailConfirmed).toBe(false);

    // Bestätigung mit gültigem Token.
    const token = confirmTokenFromMail(h.mails[0]);
    const confirm = await h.call('POST', '/api/auth/confirm', { token });
    expect(confirm.status).toBe(200);
    expect(await h.json(confirm)).toEqual({ ok: true });

    // Nach der Bestätigung: Login meldet emailConfirmed=true.
    const loginData2 = await h.json(
      await h.call('POST', '/api/auth/login', { username: 'clara', password: 'secret-pass-123' }),
    );
    expect(loginData2.emailConfirmed).toBe(true);
    expect(loginData2.token).toMatch(TOKEN_RE);
  });

  it('Token ist einweg: zweite Nutzung → 400', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', {
      username: 'david',
      password: 'secret-pass-123',
      email: 'david@example.com',
    });
    const token = confirmTokenFromMail(h.mails[0]);
    expect((await h.call('POST', '/api/auth/confirm', { token })).status).toBe(200);
    expect((await h.call('POST', '/api/auth/confirm', { token })).status).toBe(400);
  });

  it('ungültiger Token → 400', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/auth/confirm', { token: 'c'.repeat(64) })).status).toBe(400);
    expect((await h.call('POST', '/api/auth/confirm', {})).status).toBe(400);
  });

  it('Bestätigungs-Token verliert nach 30 Min seine Gültigkeit', async () => {
    const h = makeHarness();
    await h.call('POST', '/api/accounts', {
      username: 'emil',
      password: 'secret-pass-123',
      email: 'emil@example.com',
    });
    const token = confirmTokenFromMail(h.mails[0]);
    h.advance(30 * 60_000 + 1000);
    expect((await h.call('POST', '/api/auth/confirm', { token })).status).toBe(400);
  });

  it('ohne E-Mail: keine Mail, Login meldet emailConfirmed=true', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/accounts', { username: 'fred', password: 'secret-pass-123' })).status).toBe(201);
    expect(h.mails).toHaveLength(0);
    const data = await h.json(
      await h.call('POST', '/api/auth/login', { username: 'fred', password: 'secret-pass-123' }),
    );
    expect(data.emailConfirmed).toBe(true);
  });

  it('ohne Mailer (kein API-Key): Registrierung bleibt 201, keine Mail', async () => {
    const h = makeHarness({ withMailer: false });
    const res = await h.call('POST', '/api/accounts', {
      username: 'greta',
      password: 'secret-pass-123',
      email: 'greta@example.com',
    });
    expect(res.status).toBe(201);
    expect(h.mails).toHaveLength(0);
  });
});

/* ------------------------------- Parties (Admin) ------------------------------- */

describe('Party-Verwaltung (Owner-Endpunkte)', () => {
  it('POST /api/parties ohne Session → 401', async () => {
    const h = makeHarness();
    expect((await h.call('POST', '/api/parties', {})).status).toBe(401);
  });

  it('POST /api/parties → 201, UUID, Default 30 Tage', async () => {
    const h = makeHarness();
    const token = await h.login('paul');
    const res = await h.call('POST', '/api/parties', {}, { Authorization: `Bearer ${token}` });
    expect(res.status).toBe(201);
    const data = await h.json(res);
    expect(data.id).toMatch(UUID_RE);
    expect(data.expiresAt).toBe(data.createdAt + 30 * DAY_MS);
  });

  it('individuelle Gültigkeit (expiresDays)', async () => {
    const h = makeHarness();
    const token = await h.login('quinn');
    const res = await h.call('POST', '/api/parties', { title: 'Test', expiresDays: 5 }, {
      Authorization: `Bearer ${token}`,
    });
    const data = await h.json(res);
    expect(data.title).toBe('Test');
    expect(data.expiresAt).toBe(data.createdAt + 5 * DAY_MS);
  });

  it('ungültige expiresDays → 400', async () => {
    const h = makeHarness();
    const token = await h.login('rosa');
    for (const expiresDays of [0, 3.5, 'x']) {
      const res = await h.call('POST', '/api/parties', { expiresDays }, {
        Authorization: `Bearer ${token}`,
      });
      expect(res.status, `expiresDays=${String(expiresDays)}`).toBe(400);
    }
  });

  it('GET /api/parties/:id – öffentlich, aber ohne Geheimnisse', async () => {
    const h = makeHarness();
    const owner = await h.login('sam');
    const { id } = await h.createParty(owner);
    const join = await h.call('POST', `/api/parties/${id}/join`, { name: 'Tina', noteToken: 'iv.ct' });
    expect(join.status).toBe(200);
    const joined = await h.json(join);
    const participantToken = (joined.participant as { token: string }).token;

    const res = await h.call('GET', `/api/parties/${id}`);
    expect(res.status).toBe(200);
    const data = await h.json(res);
    expect(data.id).toBe(id);
    expect(data.ownerId).toBeTypeOf('string');
    expect(data.expired).toBe(false);
    expect(data.started).toBe(false);
    expect(data.assignment).toBeNull();
    const blob = JSON.stringify(data);
    expect(blob).not.toContain(participantToken);
    expect(blob).not.toContain('passwordHash');
    expect((data.participants as Array<Record<string, unknown>>)[0].token).toBeUndefined();
    expect((data.participants as Array<Record<string, unknown>>)[0].noteToken).toBe('iv.ct');
  });

  it('assignment: anonym und für fremde Sessions versteckt, nur für den Owner sichtbar', async () => {
    const h = makeHarness();
    const owner = await h.login('tilda');
    const intruder = await h.login('viktor');
    const { id } = await h.createParty(owner);

    const joinA = await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'Alva' }));
    const joinB = await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'Benno' }));
    const a = (joinA.participant as { pid: string }).pid;
    const b = (joinB.participant as { pid: string }).pid;
    const aliceToken = (joinA.participant as { token: string }).token;

    const start = await h.call('POST', `/api/parties/${id}/admin/start`, {
      assignment: { [a]: b, [b]: a },
    }, { Authorization: `Bearer ${owner}` });
    expect(start.status).toBe(200);
    // Der Start-Aufruf an den Owner liefert weiterhin die volle Tabelle.
    expect((await h.json(start)).assignment).toEqual({ [a]: b, [b]: a });

    // Anonym: keine Tabelle.
    const anon = await h.json(await h.call('GET', `/api/parties/${id}`));
    expect(anon.started).toBe(true);
    expect(anon.assignment).toBeNull();

    // Fremde (gültige) Session: ebenfalls keine Tabelle.
    const intruderData = await h.json(
      await h.call('GET', `/api/parties/${id}`, undefined, { Authorization: `Bearer ${intruder}` }),
    );
    expect(intruderData.assignment).toBeNull();

    // Teilnehmer mit eigenem Token: nur der eigene Eintrag, nie die Tabelle.
    const aliceData = await h.json(
      await h.call('GET', `/api/parties/${id}?participantToken=${aliceToken}`),
    );
    expect(aliceData.me).toBeDefined();
    expect(aliceData.assignment).toBeNull();
    expect(aliceData.myRecipientPid).toBe(b);

    // Owner mit gültiger Session: volle Tabelle.
    const ownerData = await h.json(
      await h.call('GET', `/api/parties/${id}`, undefined, { Authorization: `Bearer ${owner}` }),
    );
    expect(ownerData.assignment).toEqual({ [a]: b, [b]: a });
  });

  it('GET mit ?participantToken → eigener Eintrag vollständig, andere bleiben gestrippt', async () => {
    const h = makeHarness();
    const owner = await h.login('noah');
    const { id } = await h.createParty(owner);

    const joinA = await h.call('POST', `/api/parties/${id}/join`, { name: 'Alva', noteToken: 'ivA.ctA' });
    expect(joinA.status).toBe(200);
    const pA = (await h.json(joinA)).participant as { pid: string; token: string };

    const joinB = await h.call('POST', `/api/parties/${id}/join`, { name: 'Björn', noteToken: 'ivB.ctB' });
    expect(joinB.status).toBe(200);
    const pB = (await h.json(joinB)).participant as { pid: string; token: string };

    // Ohne Parameter: wie bisher, kein `me`-Feld.
    const plain = await h.json(await h.call('GET', `/api/parties/${id}`));
    expect(plain.me).toBeUndefined();

    // Mit eigenem Token: `me` enthält den vollständigen Eintrag (Token + NoteToken),
    // die öffentliche Liste bleibt ohne Tokens.
    const res = await h.call('GET', `/api/parties/${id}?participantToken=${pA.token}`);
    expect(res.status).toBe(200);
    const data = await h.json(res);
    expect(data.me).toMatchObject({ pid: pA.pid, name: 'Alva', token: pA.token, noteToken: 'ivA.ctA' });
    const blob = JSON.stringify(data.participants);
    expect(blob).not.toContain(pA.token);
    expect(blob).not.toContain(pB.token);
    expect((data.participants as Array<Record<string, unknown>>).every((p) => p.token === undefined)).toBe(true);
  });

  it('GET ?participantToken: unformgültig → 400, formgültig aber unbekannt → 200 ohne „me"', async () => {
    const h = makeHarness();
    const owner = await h.login('opal');
    const { id } = await h.createParty(owner);
    const join = await h.call('POST', `/api/parties/${id}/join`, { name: 'Quinn' });
    expect(join.status).toBe(200);

    // Unformgültig (zu kurz / keine Hexzeichen):
    expect((await h.call('GET', `/api/parties/${id}?participantToken=kurz`)).status).toBe(400);
    expect((await h.call('GET', `/api/parties/${id}?participantToken=${'g'.repeat(64)}`)).status).toBe(400);

    // Formgültig (64 hex), aber kein Teilnehmer besitzt diesen Token →
    // 200 mit der öffentlichen Party, aber ohne „me"-Feld.
    const res = await h.call('GET', `/api/parties/${id}?participantToken=${'a'.repeat(64)}`);
    expect(res.status).toBe(200);
    const data = await h.json(res);
    expect(data.me).toBeUndefined();
    expect(data.participants).toHaveLength(1);
  });

  it('unbekannte/ungültige Party-ID → 404 bzw. 400', async () => {
    const h = makeHarness();
    const unknown = '99999999-9999-4999-8999-999999999999';
    expect((await h.call('GET', `/api/parties/${unknown}`)).status).toBe(404);
    expect((await h.call('GET', '/api/parties/keine-uuid')).status).toBe(400);
    expect((await h.call('POST', '/api/parties/keine-uuid/join', { name: 'X' })).status).toBe(400);
  });

  it('nur Owner darf PATCH/DELETE/Start (sonst 401/403)', async () => {
    const h = makeHarness();
    const owner = await h.login('tobias');
    const other = await h.login('umut');
    const { id } = await h.createParty(owner);

    const noAuth = await h.call('PATCH', `/api/parties/${id}`, { title: 'Hack' });
    expect(noAuth.status).toBe(401);

    const notOwner = await h.call('PATCH', `/api/parties/${id}`, { title: 'Hack' }, {
      Authorization: `Bearer ${other}`,
    });
    expect(notOwner.status).toBe(403);

    expect(
      (await h.call('DELETE', `/api/parties/${id}`, undefined, { Authorization: `Bearer ${other}` })).status,
    ).toBe(403);

    const del = await h.call('DELETE', `/api/parties/${id}`, undefined, {
      Authorization: `Bearer ${owner}`,
    });
    expect(del.status).toBe(200);
    expect((await h.json(del)).deleted).toBe(true);
    expect((await h.call('GET', `/api/parties/${id}`)).status).toBe(404);
  });

  it('PATCH: Titel und Gültigkeit ändern', async () => {
    const h = makeHarness();
    const owner = await h.login('vera');
    const { id } = await h.createParty(owner);
    const res = await h.call('PATCH', `/api/parties/${id}`, { title: 'Neuer Titel', expiresDays: 7 }, {
      Authorization: `Bearer ${owner}`,
    });
    expect(res.status).toBe(200);
    const data = await h.json(res);
    expect(data.title).toBe('Neuer Titel');
    expect(data.createdAt).toBe(NOW); // createdAt bleibt unverändert
    // expiresAt = jetzt + 7 Tage (jetzt = NOW):
    expect(data.expiresAt).toBe(NOW + 7 * DAY_MS);
  });
});

/* ------------------------------- Teilnahme (ohne Login) ------------------------------- */

describe('Teilnahme (join + eigene Aktualisierung)', () => {
  it('JOIN ohne Name → 400; ungültige pid → 400', async () => {
    const h = makeHarness();
    const owner = await h.login('will');
    const { id } = await h.createParty(owner);
    expect((await h.call('POST', `/api/parties/${id}/join`, {})).status).toBe(400);
    expect(
      (await h.call('POST', `/api/parties/${id}/join`, { name: 'X', pid: 'kein-uuid' })).status,
    ).toBe(400);
  });

  it('JOIN → Teilnehmer mit UUID-pid und 64-hex-Token', async () => {
    const h = makeHarness();
    const owner = await h.login('xena');
    const { id } = await h.createParty(owner);
    const res = await h.call('POST', `/api/parties/${id}/join`, { name: 'Yvonne' });
    expect(res.status).toBe(200);
    const { participant } = await h.json(res);
    expect(participant.pid).toMatch(UUID_RE);
    expect(participant.name).toBe('Yvonne');
    expect(participant.token).toMatch(TOKEN_RE);
    expect(participant.noteToken).toBeUndefined();
  });

  it('JOIN ist idempotent: gleicher pid aktualisiert statt zu duplizieren', async () => {
    const h = makeHarness();
    const owner = await h.login('zack');
    const { id } = await h.createParty(owner);
    const pid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const first = await h.call('POST', `/api/parties/${id}/join`, { name: 'Alter Name', pid });
    expect(first.status).toBe(200);
    const second = await h.call('POST', `/api/parties/${id}/join`, {
      name: 'Neuer Name',
      noteToken: 'iv2.ct2',
      pid,
    });
    expect(second.status).toBe(200);
    const party = await h.json(await h.call('GET', `/api/parties/${id}`));
    expect((party.participants as unknown[]).length).toBe(1);
    const p = (party.participants as Array<{ name: string; noteToken?: string }>)[0];
    expect(p.name).toBe('Neuer Name');
    expect(p.noteToken).toBe('iv2.ct2');
  });

  it('PUT eigener Eintrag: Notiz aktualisieren (Token nötig)', async () => {
    const h = makeHarness();
    const owner = await h.login('anna');
    const { id } = await h.createParty(owner);
    const join = await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'Bella' }));
    const { pid, token } = join.participant as { pid: string; token: string };

    const res = await h.call('PUT', `/api/parties/${id}/participants/${pid}`, {
      token,
      noteToken: 'iv.ct',
    });
    expect(res.status).toBe(200);
    const party = await h.json(await h.call('GET', `/api/parties/${id}`));
    const p = (party.participants as Array<{ noteToken?: string }>)[0];
    expect(p.noteToken).toBe('iv.ct');
  });

  it('PUT mit falschem Token → 403; ohne Token → 400', async () => {
    const h = makeHarness();
    const owner = await h.login('carla');
    const { id } = await h.createParty(owner);
    const join = await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'Dave' }));
    const pid = (join.participant as { pid: string }).pid;

    expect(
      (await h.call('PUT', `/api/parties/${id}/participants/${pid}`, { token: 'f'.repeat(64) })).status,
    ).toBe(403);
    expect((await h.call('PUT', `/api/parties/${id}/participants/${pid}`, {})).status).toBe(400);
    expect(
      (await h.call('PUT', `/api/parties/${id}/participants/ffffffff-ffff-4fff-8fff-ffffffffffff`, {
        token: 'f'.repeat(64),
      })).status,
    ).toBe(404);
  });

  it('nach Start: Name gesperrt, Notiz editierbar', async () => {
    const h = makeHarness();
    const owner = await h.login('eli');
    const { id } = await h.createParty(owner);
    const a = (await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'A' }))).participant as {
      pid: string;
      token: string;
    };
    const b = (await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'B' }))).participant as {
      pid: string;
      token: string;
    };
    const start = await h.call('POST', `/api/parties/${id}/admin/start`, {
      assignment: { [a.pid]: b.pid, [b.pid]: a.pid },
    }, { Authorization: `Bearer ${owner}` });
    expect(start.status).toBe(200);

    // Name ändern → 403 (name-locked); Notiz ändern → 200.
    expect(
      (await h.call('PUT', `/api/parties/${id}/participants/${a.pid}`, { token: a.token, name: 'A2' })).status,
    ).toBe(403);
    const note = await h.call('PUT', `/api/parties/${id}/participants/${a.pid}`, {
      token: a.token,
      noteToken: 'iv.ct',
    });
    expect(note.status).toBe(200);
  });
});

/* ---------------------------------- Ziehung ---------------------------------- */

describe('Ziehung (admin/start)', () => {
  async function partyWithTwo(h: Harness) {
    const owner = await h.login('fred');
    const { id } = await h.createParty(owner);
    const a = (await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'A' }))).participant as {
      pid: string;
    };
    const b = (await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'B' }))).participant as {
      pid: string;
    };
    return { id, owner, a, b };
  }

  it('mit 0/1 Teilnehmern → 400', async () => {
    const h = makeHarness();
    const owner = await h.login('gina');
    const { id } = await h.createParty(owner);
    const res = await h.call('POST', `/api/parties/${id}/admin/start`, { assignment: {} }, {
      Authorization: `Bearer ${owner}`,
    });
    expect(res.status).toBe(400);
  });

  it('valides Start → started, startedAt, assignment gespeichert', async () => {
    const h = makeHarness();
    const { id, owner, a, b } = await partyWithTwo(h);
    const res = await h.call('POST', `/api/parties/${id}/admin/start`, {
      assignment: { [a.pid]: b.pid, [b.pid]: a.pid },
    }, { Authorization: `Bearer ${owner}` });
    expect(res.status).toBe(200);
    const data = await h.json(res);
    expect(data.started).toBe(true);
    expect(data.startedAt).toBe(NOW);
    expect(data.assignment).toEqual({ [a.pid]: b.pid, [b.pid]: a.pid });
  });

  it('Selbstziehung/fehlende Zuteilung → 400', async () => {
    const h = makeHarness();
    const { id, owner, a, b } = await partyWithTwo(h);
    expect(
      (await h.call('POST', `/api/parties/${id}/admin/start`, {
        assignment: { [a.pid]: a.pid, [b.pid]: b.pid },
      }, { Authorization: `Bearer ${owner}` })).status,
    ).toBe(400);
    expect(
      (await h.call('POST', `/api/parties/${id}/admin/start`, {
        assignment: { [a.pid]: b.pid },
      }, { Authorization: `Bearer ${owner}` })).status,
    ).toBe(400);
  });

  it('fehlende assignment → 400; doppeltes Start → 409', async () => {
    const h = makeHarness();
    const { id, owner, a, b } = await partyWithTwo(h);
    expect(
      (await h.call('POST', `/api/parties/${id}/admin/start`, {}, { Authorization: `Bearer ${owner}` })).status,
    ).toBe(400);
    expect(
      (await h.call('POST', `/api/parties/${id}/admin/start`, {
        assignment: { [a.pid]: b.pid, [b.pid]: a.pid },
      }, { Authorization: `Bearer ${owner}` })).status,
    ).toBe(200);
    expect(
      (await h.call('POST', `/api/parties/${id}/admin/start`, {
        assignment: { [a.pid]: b.pid, [b.pid]: a.pid },
      }, { Authorization: `Bearer ${owner}` })).status,
    ).toBe(409);
  });

  it('nach Start kann niemand mehr beitreten', async () => {
    const h = makeHarness();
    const { id, owner, a, b } = await partyWithTwo(h);
    await h.call('POST', `/api/parties/${id}/admin/start`, {
      assignment: { [a.pid]: b.pid, [b.pid]: a.pid },
    }, { Authorization: `Bearer ${owner}` });
    expect((await h.call('POST', `/api/parties/${id}/join`, { name: 'Zu spät' })).status).toBe(403);
  });
});

/* ------------------------------- Ablauf & Löschung ------------------------------- */

describe('Ablauf der Party (expired + Grace-Periode)', () => {
  it('nach Ablauf: expired=true, kein Join, kein Start; nach Grace: 404', async () => {
    const h = makeHarness();
    const owner = await h.login('hana');
    const { id, expiresAt } = await h.createParty(owner, { expiresDays: 1 });
    expect(expiresAt).toBe(NOW + DAY_MS);
    const join = await h.json(await h.call('POST', `/api/parties/${id}/join`, { name: 'Ivo' }));
    const pid = (join.participant as { pid: string; token: string }).pid;

    // Genau am Ablaufzeitpunkt ist die Party noch gültig (expired nur STRENG danach).
    h.advance(DAY_MS);
    expect((await h.json(await h.call('GET', `/api/parties/${id}`))).expired).toBe(false);

    // Kurz danach: abgelaufen.
    h.advance(1000);
    const get = await h.json(await h.call('GET', `/api/parties/${id}`));
    expect(get.expired).toBe(true);
    expect((await h.call('POST', `/api/parties/${id}/join`, { name: 'Zu spät' })).status).toBe(403);
    expect(
      (await h.call('PUT', `/api/parties/${id}/participants/${pid}`, {
        token: (join.participant as { token: string }).token,
        noteToken: 'x.y',
      })).status,
    ).toBe(403);

    // Nach der 30-tägigen Grace-Periode: KV-TTL läuft ab → 404.
    h.advance(GRACE_MS + 1000);
    expect((await h.call('GET', `/api/parties/${id}`)).status).toBe(404);
  });
});

/* ------------------------------- Globales Rate-Limit ------------------------------- */

describe('globales API-Rate-Limit', () => {
  it('nach apiPerMin Anfragen pro IP → 429 mit retryAfterSeconds', async () => {
    const h = makeHarness({ apiPerMin: 3 });
    const id = '11111111-1111-4111-8111-111111111111';
    for (let i = 0; i < 3; i++) {
      expect((await h.call('GET', `/api/parties/${id}`)).status).toBe(404);
    }
    const res = await h.call('GET', `/api/parties/${id}`);
    expect(res.status).toBe(429);
    const data = await h.json(res);
    expect(data.retryAfterSeconds).toBeGreaterThan(0);
    expect(data.retryAfterSeconds).toBeLessThanOrEqual(60);

    // /health bleibt frei.
    expect((await h.call('GET', '/health')).status).toBe(200);
  });

  it('anderer Client (IP) hat ein eigenes Kontingent', async () => {
    const h = makeHarness({ apiPerMin: 1 });
    const id = '11111111-1111-4111-8111-111111111111';
    expect((await h.call('GET', `/api/parties/${id}`, undefined, { 'cf-connecting-ip': '1.2.3.4' })).status).toBe(404);
    expect((await h.call('GET', `/api/parties/${id}`, undefined, { 'cf-connecting-ip': '1.2.3.4' })).status).toBe(429);
    // Andere IP darf weiterhin.
    expect((await h.call('GET', `/api/parties/${id}`, undefined, { 'cf-connecting-ip': '5.6.7.8' })).status).toBe(404);
  });
});
