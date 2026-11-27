/**
 * Einfaches Rate-Limiting auf Basis von KV (fester Zeitfenster-Counter).
 *
 * Hinweis: KV put/get ist nicht atomar, daher ist das Limit eine
 * Näherung. Für die hier relevanten Größenordnungen (Party-Traffic,
 * Brute-Force-Schutz beim Passwort) ist das ausreichend.
 */

import type { KVBinder } from './types.js';
import { KV_RL_PREFIX } from './types.js';

interface RlEntry {
  windowStart: number;
  count: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

/**
 * Erhöht den Zähler für `key` im aktuellen Fenster und prüft das Limit.
 * @param key  eindeutiger Schlüssel (z. B. IP oder Party+IP)
 * @param limit maximale Anzahl pro Fenster
 * @param windowMs Fensterlänge in ms
 * @param now aktuelle Zeit (epoch ms)
 */
export async function checkRateLimit(
  kv: KVBinder,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<RateLimitResult> {
  const fullKey = KV_RL_PREFIX + key;
  const raw = await kv.get(fullKey);
  let entry: RlEntry = raw ? (JSON.parse(raw) as RlEntry) : { windowStart: now, count: 0 };

  // Fenster abgelaufen → neu starten.
  if (now - entry.windowStart >= windowMs) {
    entry = { windowStart: now, count: 0 };
  }

  if (entry.count >= limit) {
    return { allowed: false, retryAfterMs: Math.max(0, entry.windowStart + windowMs - now) };
  }

  entry.count += 1;
  await kv.put(fullKey, JSON.stringify(entry), {
    expirationTtl: Math.ceil(windowMs / 1000) + 30,
  });
  return { allowed: true, retryAfterMs: 0 };
}
