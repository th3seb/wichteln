import { describe, expect, it } from 'vitest';
import { decryptNote, encryptNote, isValidPartyKey, newParticipantId, newPartyKey } from '../partyCrypto';

describe('newPartyKey', () => {
  it('liefert 64 hex-Zeichen', () => {
    const key = newPartyKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('erzeugt pro Aufruf einen anderen Key', () => {
    expect(newPartyKey()).not.toBe(newPartyKey());
  });
});

describe('isValidPartyKey', () => {
  it('akzeptiert gültige Keys', () => {
    expect(isValidPartyKey(newPartyKey())).toBe(true);
    expect(isValidPartyKey('a'.repeat(64))).toBe(true);
  });

  it('lehnt ungültige Formate ab', () => {
    expect(isValidPartyKey('')).toBe(false);
    expect(isValidPartyKey('abc')).toBe(false);
    expect(isValidPartyKey('a'.repeat(63))).toBe(false);
    expect(isValidPartyKey('a'.repeat(65))).toBe(false);
    expect(isValidPartyKey('g'.repeat(64))).toBe(false);
  });
});

describe('newParticipantId', () => {
  it('liefert eine gültige UUID v4', () => {
    const pid = newParticipantId();
    expect(pid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('erzeugt pro Aufruf eine andere ID', () => {
    expect(newParticipantId()).not.toBe(newParticipantId());
  });
});

describe('encryptNote / decryptNote', () => {
  const key = newPartyKey();

  it('Rückweg: verschlüsseln und entschlüsseln liefert die Notiz zurück', async () => {
    const note = 'Mag Schokolade und Kugelschreiber 🍫';
    const token = await encryptNote(key, note);
    await expect(decryptNote(key, token)).resolves.toBe(note);
  });

  it('unterstützt Umlaute, Emojis und leere Zeichenketten', async () => {
    for (const note of ['Ärgerlich', 'Müllerstraße 12 🎅🎁', '']) {
      const token = await encryptNote(key, note);
      await expect(decryptNote(key, token)).resolves.toBe(note);
    }
  });

  it('NoteToken besteht aus zwei base64url-Teilen (iv.ciphertext)', async () => {
    const token = await encryptNote(key, 'Test');
    const parts = token.split('.');
    expect(parts).toHaveLength(2);
    for (const p of parts) expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('ist keine bloße Base64-Kodierung des Klartexts', async () => {
    const note = 'Geheimnotiz';
    const token = await encryptNote(key, note);
    expect(token).not.toContain(note);
    expect(token).not.toContain(btoa(note));
  });

  it('erzeugt pro Aufruf einen anderen Token (frischer IV)', async () => {
    const t1 = await encryptNote(key, 'Hans');
    const t2 = await encryptNote(key, 'Hans');
    expect(t1).not.toBe(t2);
  });

  it('entschlüsselt die Notiz nicht mit fremdem Party-Key', async () => {
    const otherKey = newPartyKey();
    const token = await encryptNote(key, 'Alice');
    await expect(decryptNote(otherKey, token)).rejects.toThrow();
  });

  it('entdeckt einen manipulierten Chiffretext', async () => {
    const token = await encryptNote(key, 'Alice');
    const [iv, ct] = token.split('.');
    // Einfache Manipulation: letztes Zeichen des Chiffretextrags ändern.
    const flipped = ct.slice(0, -1) + (ct.endsWith('A') ? 'B' : 'A');
    await expect(decryptNote(key, `${iv}.${flipped}`)).rejects.toThrow();
  });

  it('lehnt ein ungültiges NoteToken-Format ab', async () => {
    await expect(decryptNote(key, '')).rejects.toThrow();
    await expect(decryptNote(key, 'ohnePunkt')).rejects.toThrow();
    await expect(decryptNote(key, 'a.b.c')).rejects.toThrow();
    await expect(decryptNote(key, '.leererTeil')).rejects.toThrow();
  });

  it('lehnt einen ungültigen Party-Key ab', async () => {
    const token = await encryptNote(key, 'Alice');
    await expect(decryptNote('zu-kurz', token)).rejects.toThrow();
    await expect(encryptNote('zu-kurz', 'Alice')).rejects.toThrow();
  });
});
