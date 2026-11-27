import { describe, expect, it } from 'vitest';
import { makeId, uuidFromRandom } from '../uuid';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidFromRandom', () => {
  it('liefert UUID mit gesetzten Version- und Variant-Bits', () => {
    // 0xff füllt auch die reservierten Bitfelder – die müssen überschrieben werden.
    const id = uuidFromRandom(new Uint8Array(16).fill(0xff));
    expect(id).toMatch(UUID_V4);
  });

  it('liefert bei verschiedenen Bytes verschiedene IDs', () => {
    const a = uuidFromRandom(new Uint8Array(16));
    const b = uuidFromRandom(new Uint8Array(16).fill(1));
    expect(a).not.toBe(b);
  });
});

describe('makeId', () => {
  it('liefert eindeutige IDs im UUID-Format', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = makeId();
      expect(id).toMatch(UUID_V4);
      seen.add(id);
    }
    expect(seen.size).toBe(1000);
  });

  it('nutzt getRandomValues-Fallback, wenn randomUUID fehlt (Plain-HTTP ohne Secure Context)', () => {
    const c = globalThis.crypto;
    const own = Object.getOwnPropertyDescriptor(c, 'randomUUID');
    // Simuliert einen Browser ohne Secure Context: crypto.randomUUID ist undefined.
    Object.defineProperty(c, 'randomUUID', { value: undefined, configurable: true });
    try {
      for (let i = 0; i < 100; i++) {
        expect(makeId()).toMatch(UUID_V4);
      }
    } finally {
      if (own) Object.defineProperty(c, 'randomUUID', own);
      else delete (c as { randomUUID?: unknown }).randomUUID;
    }
  });
});
