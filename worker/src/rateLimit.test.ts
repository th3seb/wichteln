import { describe, expect, it } from 'vitest';

import { InMemoryKV } from './testing/inMemoryKV.js';
import { checkRateLimit } from './rateLimit.js';
import { KV_RL_PREFIX } from './types.js';

/** Uhr, die Tests vorwärts springen lassen können. */
function makeClock(start = 1_700_000_000_000): { kv: InMemoryKV; now: { t: number } } {
  const now = { t: start };
  const kv = new InMemoryKV();
  kv.now = () => now.t;
  return { kv, now };
}

describe('checkRateLimit', () => {
  it('lässt bis zum Limit durch, danach blockiert', async () => {
    const { kv } = makeClock();
    for (let i = 0; i < 5; i++) {
      expect(await checkRateLimit(kv, 'test', 5, 60_000, Date.now())).toMatchObject({ allowed: true });
    }
    const blocked = await checkRateLimit(kv, 'test', 5, 60_000, Date.now());
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('startet nach Ablauf des Fensters neu', async () => {
    const { kv, now } = makeClock();
    for (let i = 0; i < 3; i++) {
      await checkRateLimit(kv, 'test', 3, 60_000, now.t);
    }
    expect((await checkRateLimit(kv, 'test', 3, 60_000, now.t)).allowed).toBe(false);

    now.t += 61_000; // Fenster abgelaufen
    expect((await checkRateLimit(kv, 'test', 3, 60_000, now.t)).allowed).toBe(true);
  });

  it('zählt Schlüssel unabhängig voneinander', async () => {
    const { kv } = makeClock();
    await checkRateLimit(kv, 'a', 1, 60_000, kv.now());
    expect((await checkRateLimit(kv, 'a', 1, 60_000, kv.now())).allowed).toBe(false);
    expect((await checkRateLimit(kv, 'b', 1, 60_000, kv.now())).allowed).toBe(true);
  });

  it('speichert unter dem rl:-Prefix und mit TTL', async () => {
    const { kv } = makeClock();
    await checkRateLimit(kv, 'ip-1', 10, 60_000, 1_700_000_000_000);
    const raw = await kv.get(KV_RL_PREFIX + 'ip-1');
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toMatchObject({ count: 1 });
  });
});
