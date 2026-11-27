import { describe, expect, it } from 'vitest';

import { InMemoryKV } from './testing/inMemoryKV.js';
import {
  deleteParty,
  readParty,
  readPartyOrGone,
  updateParty,
  writeParty,
} from './store.js';
import { DAY_MS, GRACE_MS, KV_PARTY_PREFIX, type KVBinder, type Party } from './types.js';

const NOW = 1_700_000_000_000;

function sampleParty(id: string): Party {
  return {
    id,
    title: 'Test-Party',
    ownerId: '11111111-1111-4111-8111-111111111111',
    createdAt: NOW,
    expiresAt: NOW + 30 * DAY_MS,
    version: 1,
    participants: [{ pid: 'p1', name: 'Anna', token: 't1', joinedAt: NOW, updatedAt: NOW }],
    assignment: null,
    started: false,
    startedAt: null,
  };
}

/**
 * KV-Wrapper, der an einem bestimmten `get`-Aufruf einen parallelen
 * Schreibzug simuliert (Version hochzählen), um Konflikte zu provozieren.
 */
function makeConflictKV(
  inner: InMemoryKV,
  key: string,
  bumpOnCall: (callNumber: number) => boolean,
): KVBinder {
  let calls = 0;
  return {
    get: async (k: string) => {
      if (k === key) {
        calls += 1;
        if (bumpOnCall(calls)) {
          const raw = await inner.get(k);
          if (raw) {
            const party = JSON.parse(raw) as Party;
            party.version += 1; // "paralleler" Schreibzug
            await inner.put(k, JSON.stringify(party), { expirationTtl: 365 * DAY_MS });
          }
        }
      }
      return inner.get(k);
    },
    put: (k, v, o) => inner.put(k, v, o),
    delete: (k) => inner.delete(k),
  };
}

describe('writeParty / readParty', () => {
  it('speichert und liest die Party verlustfrei', async () => {
    const kv = new InMemoryKV();
    const party = sampleParty('id-1');
    await writeParty({ PARTY_KV: kv }, party, NOW);
    expect(await readParty({ PARTY_KV: kv }, 'id-1')).toEqual(party);
  });

  it('liefert null für unbekannte Parteien', async () => {
    const kv = new InMemoryKV();
    expect(await readParty({ PARTY_KV: kv }, 'keine').then((p) => p)).toBeNull();
  });

  it('setzt die KV-TTL auf Ablauf + Gnadenfrist', async () => {
    const kv = new InMemoryKV();
    kv.now = () => NOW;
    const party = sampleParty('id-2'); // expiresAt = NOW + 30d
    let seenTtl: number | undefined;
    const kvSpy: KVBinder = {
      get: (k) => kv.get(k),
      put: async (k, v, o) => {
        seenTtl = o?.expirationTtl;
        return kv.put(k, v, o);
      },
      delete: (k) => kv.delete(k),
    };
    await writeParty({ PARTY_KV: kvSpy }, party, NOW);
    const expected = Math.ceil((party.expiresAt + GRACE_MS - NOW) / 1000);
    expect(seenTtl).toBe(expected);
    expect(seenTtl).toBe((60 * DAY_MS) / 1000); // 30d + 30d, TTL in Sekunden
  });

  it('deleteParty entfernt den Schlüssel', async () => {
    const kv = new InMemoryKV();
    await writeParty({ PARTY_KV: kv }, sampleParty('id-3'), NOW);
    await deleteParty({ PARTY_KV: kv }, 'id-3');
    expect(await readParty({ PARTY_KV: kv }, 'id-3')).toBeNull();
  });
});

describe('readPartyOrGone', () => {
  it('markiert die Party als gone nach Ablauf der Gnadenfrist', async () => {
    const kv = new InMemoryKV();
    kv.now = () => NOW;
    const party = sampleParty('id-gone');
    // Direkt mit großer TTL einfügen, damit das Dokument auch nach der
    // Gnadenfrist noch existiert (die echte KV würde es dann löschen).
    await kv.put(KV_PARTY_PREFIX + 'id-gone', JSON.stringify(party), { expirationTtl: 365 * DAY_MS });

    expect(await readPartyOrGone({ PARTY_KV: kv }, 'id-gone', NOW)).toMatchObject({ gone: false });
    expect(
      await readPartyOrGone({ PARTY_KV: kv }, 'id-gone', NOW + party.expiresAt - NOW + GRACE_MS + 1),
    ).toMatchObject({ gone: true });
  });
});

describe('updateParty (optimistische Sperre)', () => {
  it('wendet den Mutator an und erhöht die Version', async () => {
    const kv = new InMemoryKV();
    await writeParty({ PARTY_KV: kv }, sampleParty('id-4'), NOW);
    const result = await updateParty(
      { PARTY_KV: kv },
      'id-4',
      (party) => {
        party.title = 'Neuer Titel';
        return party;
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.party.version).toBe(2);
      expect(result.party.title).toBe('Neuer Titel');
    }
  });

  it('gibt Fehler-Strings des Mutators unverändert zurück', async () => {
    const kv = new InMemoryKV();
    await writeParty({ PARTY_KV: kv }, sampleParty('id-5'), NOW);
    const result = await updateParty({ PARTY_KV: kv }, 'id-5', () => 'expired', NOW);
    expect(result).toEqual({ ok: false, error: 'expired' });
  });

  it('liefert not-found für unbekannte Parteien', async () => {
    const kv = new InMemoryKV();
    const result = await updateParty({ PARTY_KV: kv }, 'nix', (p) => p, NOW);
    expect(result).toEqual({ ok: false, error: 'not-found' });
  });

  it('wiederholt den Zyklus bei einem Konflikt (frischer Zustand)', async () => {
    const inner = new InMemoryKV();
    const key = KV_PARTY_PREFIX + 'id-6';
    // Nur beim 2. get (das Re-Read) einen parallelen Schreibzug simulieren.
    const kv = makeConflictKV(inner, key, (call) => call === 2);
    await inner.put(key, JSON.stringify(sampleParty('id-6')), { expirationTtl: 365 * DAY_MS });

    const result = await updateParty(
      { PARTY_KV: kv },
      'id-6',
      (party) => {
        party.title = 'nach Konflikt';
        return party;
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      // Version 1 (Start) + 1 (simulierter paralleler Schreibzug) + 1 (eigener Schreibzug)
      expect(result.party.version).toBe(3);
      expect(result.party.title).toBe('nach Konflikt');
    }
    expect(await readParty({ PARTY_KV: inner }, 'id-6')).toMatchObject({ version: 3 });
  });

  it('gibt nach maxAttempts bei dauerhaften Konflikten auf', async () => {
    const inner = new InMemoryKV();
    const key = KV_PARTY_PREFIX + 'id-7';
    // Bei JEDEM Re-Read (gerade Aufrufe) Konflikt provozieren.
    const kv = makeConflictKV(inner, key, (call) => call % 2 === 0);
    await inner.put(key, JSON.stringify(sampleParty('id-7')), { expirationTtl: 365 * DAY_MS });

    const result = await updateParty(
      { PARTY_KV: kv },
      'id-7',
      (party) => {
        party.title = 'nie erreicht';
        return party;
      },
      NOW,
      5,
    );
    expect(result).toEqual({ ok: false, error: 'conflict' });
  });
});
