/**
 * KV-Speicher für Konten, Login-Sessions und Reset-Tokens.
 *
 * KV-Layout (alle Schlüssel in PARTY_KV):
 *  - `user:<accountId>`            → Konto-Dokument (JSON, Version-Field)
 *  - `user:name:<username>`        → accountId (einfacher String, eindeutiger Index)
 *  - `session:<token>`             → { accountId } (TTL 12 h)
 *  - `reset:<token>`               → accountId (TTL 15 Min)
 *  - `confirm:<token>`             → accountId (TTL 30 Min, E-Mail-Bestätigung)
 *
 * Der Worker hat keine Transaktionen; Konto-Dokumente nutzen dasselbe
 * optimistic-locking-Muster (Version-Field) wie Parties.
 */

import { randomToken, uuidV4 } from './crypto.js';
import type { Account, Env } from './types.js';
import {
  CONFIRM_TOKEN_TTL_MS,
  KV_CONFIRM_PREFIX,
  KV_RESET_PREFIX,
  KV_SESSION_PREFIX,
  KV_USER_PREFIX,
  RESET_TOKEN_TTL_MS,
  SESSION_TTL_MS,
} from './types.js';

function keyFor(id: string): string {
  return KV_USER_PREFIX + id;
}

function nameKeyFor(username: string): string {
  return KV_USER_PREFIX + 'name:' + username;
}

export async function readUser(env: Env, id: string): Promise<Account | null> {
  const raw = await env.PARTY_KV.get(keyFor(id));
  if (!raw) return null;
  return JSON.parse(raw) as Account;
}

/** Findet ein Konto über den eindeutigen Namensindex. */
export async function findUserByUsername(env: Env, username: string): Promise<Account | null> {
  const id = await env.PARTY_KV.get(nameKeyFor(username));
  if (!id) return null;
  return readUser(env, id);
}

/**
 * Legt ein Konto an und belegt den Benutzernamen.
 *
 * Reihenfolge: Dokument schreiben → Namensindex setzen → Re-Check.
 * Verliert ein paralleler Schreibzug den Namens-Re-Check, wird das eigene
 * (nun doppelte) Dokument wieder gelöscht.
 */
export async function registerUser(
  env: Env,
  username: string,
  passwordHash: string,
  email: string | undefined,
  now: number,
): Promise<{ ok: true; account: Account } | { ok: false; error: 'taken' }> {
  const existingId = await env.PARTY_KV.get(nameKeyFor(username));
  if (existingId !== null) {
    const existing = await readUser(env, existingId);
    if (existing) return { ok: false, error: 'taken' };
    // Index ohne Dokument (sollte nicht vorkommen): sicherheitshalber als belegt behandeln.
    return { ok: false, error: 'taken' };
  }

  const account: Account = {
    id: uuidV4(),
    username,
    passwordHash,
    email,
    createdAt: now,
    version: 1,
  };
  await env.PARTY_KV.put(keyFor(account.id), JSON.stringify(account));
  await env.PARTY_KV.put(nameKeyFor(username), account.id);

  const winnerId = await env.PARTY_KV.get(nameKeyFor(username));
  if (winnerId !== account.id) {
    await env.PARTY_KV.delete(keyFor(account.id));
    return { ok: false, error: 'taken' };
  }
  return { ok: true, account };
}

export type UserUpdateResult = { ok: true; account: Account } | { ok: false; error: string };

/**
 * Lese-/Schreib-Zyklus für Konten mit optimistischer Sperre
 * (gleiches Muster wie `updateParty`).
 */
export async function updateUser(
  env: Env,
  id: string,
  mutator: (account: Account) => Account | string,
  maxAttempts = 5,
): Promise<UserUpdateResult> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const raw = await env.PARTY_KV.get(keyFor(id));
    if (!raw) return { ok: false, error: 'not-found' };
    const before = JSON.parse(raw) as Account;
    const origVersion = before.version;

    const next = mutator(before);
    if (typeof next === 'string') return { ok: false, error: next };
    next.version = origVersion + 1;

    const rawAfter = await env.PARTY_KV.get(keyFor(id));
    if (!rawAfter) return { ok: false, error: 'not-found' };
    const current = JSON.parse(rawAfter) as Account;
    if (current.version !== origVersion) continue; // Konflikt → erneut versuchen

    await env.PARTY_KV.put(keyFor(id), JSON.stringify(next));
    return { ok: true, account: next };
  }
  return { ok: false, error: 'conflict' };
}

/* ------------------------------- Sessions -------------------------------- */

/** Legt eine Login-Session an (Token in KV, TTL 12 h). */
export async function createSession(
  env: Env,
  accountId: string,
  now: number,
): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  await env.PARTY_KV.put(
    KV_SESSION_PREFIX + token,
    JSON.stringify({ accountId }),
    { expirationTtl: Math.ceil(SESSION_TTL_MS / 1000) },
  );
  return { token, expiresAt: now + SESSION_TTL_MS };
}

export async function getSession(env: Env, token: string): Promise<{ accountId: string } | null> {
  const raw = await env.PARTY_KV.get(KV_SESSION_PREFIX + token);
  if (!raw) return null;
  return JSON.parse(raw) as { accountId: string };
}

export async function deleteSession(env: Env, token: string): Promise<void> {
  await env.PARTY_KV.delete(KV_SESSION_PREFIX + token);
}

/* ----------------------------- Reset-Tokens ------------------------------ */

/** Belegt den Reset-Token im KV (TTL 15 Min, damit er auch ohne Dokument-Aktualisierung abläuft). */
export async function issueResetToken(env: Env, accountId: string, token: string): Promise<void> {
  await env.PARTY_KV.put(KV_RESET_PREFIX + token, accountId, {
    expirationTtl: Math.ceil(RESET_TOKEN_TTL_MS / 1000),
  });
}

export async function findAccountByResetToken(env: Env, token: string): Promise<string | null> {
  return env.PARTY_KV.get(KV_RESET_PREFIX + token);
}

export async function revokeResetToken(env: Env, token: string): Promise<void> {
  await env.PARTY_KV.delete(KV_RESET_PREFIX + token);
}

/* ------------------------- E-Mail-Bestätigungs-Tokens ---------------------- */

/** Belegt den Bestätigungs-Token im KV (TTL 30 Min, läuft automatisch ab). */
export async function issueConfirmToken(env: Env, accountId: string, token: string): Promise<void> {
  await env.PARTY_KV.put(KV_CONFIRM_PREFIX + token, accountId, {
    expirationTtl: Math.ceil(CONFIRM_TOKEN_TTL_MS / 1000),
  });
}

export async function findAccountByConfirmToken(env: Env, token: string): Promise<string | null> {
  return env.PARTY_KV.get(KV_CONFIRM_PREFIX + token);
}

export async function revokeConfirmToken(env: Env, token: string): Promise<void> {
  await env.PARTY_KV.delete(KV_CONFIRM_PREFIX + token);
}
