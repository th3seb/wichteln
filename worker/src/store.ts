/**
 * KV-Abstraktion mit optimistischer Sperre (Version-Field).
 *
 * Der Worker hat keine Transaktionen; um "lost updates" zu vermeiden,
 * liest `updateParty` die Party, wendet den Mutator an, prüft die
 * Version erneut und schreibt nur, wenn sich nichts geändert hat.
 * Bei einem Konflikt wird der komplette Lese-/Schreibzyklus (mit dem
 * aktuellen Zustand) wiederholt – der Mutator muss daher eine reine
 * Funktion des Eingabezustands sein.
 */

import type { Env, Party } from './types.js';
import { GRACE_MS, KV_PARTY_PREFIX } from './types.js';

function keyFor(id: string): string {
  return KV_PARTY_PREFIX + id;
}

/** TTL (Sekunden) für den KV-Schlüssel: bis Ablauf + Gnadenfrist. */
function partyTtlSeconds(party: Party, now: number): number {
  const ttlMs = party.expiresAt + GRACE_MS - now;
  return Math.max(1, Math.ceil(ttlMs / 1000));
}

export async function readParty(env: Env, id: string): Promise<Party | null> {
  const raw = await env.PARTY_KV.get(keyFor(id));
  if (!raw) return null;
  return JSON.parse(raw) as Party;
}

/** Liest die Party und behandelt sie als "weg", falls Ablauf + Gnadenfrist überschritten sind. */
export async function readPartyOrGone(
  env: Env,
  id: string,
  now: number,
): Promise<{ party: Party; gone: boolean } | null> {
  const party = await readParty(env, id);
  if (!party) return null;
  const gone = now > party.expiresAt + GRACE_MS;
  return { party, gone };
}

export async function writeParty(env: Env, party: Party, now: number): Promise<void> {
  await env.PARTY_KV.put(keyFor(party.id), JSON.stringify(party), {
    expirationTtl: partyTtlSeconds(party, now),
  });
}

export async function deleteParty(env: Env, id: string): Promise<void> {
  await env.PARTY_KV.delete(keyFor(id));
}

export type UpdateResult =
  | { ok: true; party: Party }
  | { ok: false; error: string };

/**
 * Lese-/Schreib-Zyklus mit optimistischer Sperre und Wiederholung bei Konflikten.
 *
 * Der Mutator erhält den AKTUELLEN Zustand und liefert entweder die neue
 * Party (mutiert oder neu) oder einen Fehler-String ("not-found", "started",
 * "expired", ...). Bei einem Versionskonflikt wird erneut gelesen und der
 * Mutator auf den frischen Zustand angewendet.
 */
export async function updateParty(
  env: Env,
  id: string,
  mutator: (party: Party) => Party | string,
  now: number,
  maxAttempts = 5,
): Promise<UpdateResult> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const raw = await env.PARTY_KV.get(keyFor(id));
    if (!raw) return { ok: false, error: 'not-found' };
    const before = JSON.parse(raw) as Party;
    const origVersion = before.version;

    const next = mutator(before);
    if (typeof next === 'string') return { ok: false, error: next };
    next.version = origVersion + 1;

    // Zweites Lesen, um parallele Schreibzüge zu erkennen.
    const rawAfter = await env.PARTY_KV.get(keyFor(id));
    if (!rawAfter) return { ok: false, error: 'not-found' };
    const current = JSON.parse(rawAfter) as Party;
    if (current.version !== origVersion) continue; // Konflikt → erneut versuchen

    await env.PARTY_KV.put(keyFor(id), JSON.stringify(next), {
      expirationTtl: partyTtlSeconds(next, now),
    });
    return { ok: true, party: next };
  }
  return { ok: false, error: 'conflict' };
}
