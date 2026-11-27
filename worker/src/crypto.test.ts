import { describe, expect, it } from 'vitest';

import { bytesToHex, hashPassword, hexToBytes, randomToken, uuidV4, verifyPassword } from './crypto.js';
import { PBKDF2_ITERATIONS, UUID_RE } from './types.js';

describe('bytesToHex / hexToBytes', () => {
  it('wandelt Bytes verlustfrei in Hex und zurück', () => {
    const bytes = new Uint8Array([0, 1, 10, 128, 255]);
    const hex = bytesToHex(bytes);
    expect(hex).toBe('00010a80ff');
    expect(Array.from(hexToBytes(hex))).toEqual([0, 1, 10, 128, 255]);
  });

  it('verwirft ungültige Hex-Zeichenfolgen', () => {
    expect(() => hexToBytes('abc')).toThrow(); // ungerade Länge
    expect(() => hexToBytes('zz')).toThrow(); // keine Hex-Ziffern
  });
});

describe('hashPassword / verifyPassword', () => {
  it('erzeugt das Format <iter>:<saltHex>:<hashHex>', async () => {
    const hash = await hashPassword('sehr-geheim');
    const parts = hash.split(':');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe(String(PBKDF2_ITERATIONS));
    expect(parts[1]).toMatch(/^[0-9a-f]{32}$/); // 16 Byte Salz
    expect(parts[2]).toMatch(/^[0-9a-f]{64}$/); // 32 Byte Key
  });

  it('verifiziert das richtige Passwort und verwirft das falsche', async () => {
    const hash = await hashPassword('sehr-geheim');
    expect(await verifyPassword('sehr-geheim', hash)).toBe(true);
    expect(await verifyPassword('sehr-geheim!', hash)).toBe(false);
    expect(await verifyPassword('SEHR-GEHEIM', hash)).toBe(false);
  });

  it('nutzt pro Hash ein frisches Salz', async () => {
    const a = await hashPassword('dasselbe-passwort');
    const b = await hashPassword('dasselbe-passwort');
    expect(a).not.toBe(b);
    // Beide Hashes verifizieren aber gegen dasselbe Passwort.
    expect(await verifyPassword('dasselbe-passwort', b)).toBe(true);
  });

  it('liefert für ungültiges Hash-Format false statt Exception', async () => {
    expect(await verifyPassword('passwort', 'quatsch')).toBe(false);
    expect(await verifyPassword('passwort', '1:2:3')).toBe(false);
    expect(await verifyPassword('passwort', 'abc:zzzz:zzzz')).toBe(false);
  });
});

describe('randomToken', () => {
  it('liefert ein 64-stelliges Hex-Token (32 Byte)', () => {
    const token = randomToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ist kryptografisch zufällig (keine Duplikate)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) seen.add(randomToken());
    expect(seen.size).toBe(100);
  });
});

describe('uuidV4', () => {
  it('erzeugt gültige UUID-v4-Strings', () => {
    for (let i = 0; i < 50; i++) {
      const id = uuidV4();
      expect(id).toMatch(UUID_RE);
    }
  });

  it('sind eindeutig', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(uuidV4());
    expect(seen.size).toBe(500);
  });
});
