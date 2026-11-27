import { describe, expect, it } from 'vitest';
import { decryptAssignment, encryptAssignment } from '../crypto';

describe('encryptAssignment / decryptAssignment', () => {
  it('Rückweg: verschlüsseln und entschlüsseln liefert den Klartext zurück', async () => {
    const name = 'Frau Müller 🎄';
    const token = await encryptAssignment(name);
    await expect(decryptAssignment(token)).resolves.toBe(name);
  });

  it('unterstützt Umlaute, Emojis und leere Zeichenketten', async () => {
    for (const text of ['Ärgerlich', 'Müllerstraße 12 🎅🎁', '']) {
      const token = await encryptAssignment(text);
      await expect(decryptAssignment(token)).resolves.toBe(text);
    }
  });

  it('erzeugt pro Aufruf einen anderen Token (frischer Schlüssel + IV)', async () => {
    const t1 = await encryptAssignment('Hans');
    const t2 = await encryptAssignment('Hans');
    expect(t1).not.toBe(t2);
  });

  it('ist keine bloße Base64-Kodierung des Klartexts', async () => {
    const name = 'GeheimName';
    const token = await encryptAssignment(name);
    // Weder Klartext noch dessen Base64-Form dürfen im Token vorkommen.
    expect(token).not.toContain(name);
    expect(token).not.toContain(btoa(name));
    // Token besteht aus drei base64url-Teilen: iv.key.ciphertext
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    for (const p of parts) expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('entschlüsselt den Chiffretext nicht mit fremdem Schlüssel', async () => {
    const token1 = await encryptAssignment('Alice');
    const [iv, , ct] = token1.split('.');
    const token2 = await encryptAssignment('Alice');
    const [, key2] = token2.split('.');
    await expect(decryptAssignment([iv, key2, ct].join('.'))).rejects.toThrow();
  });

  it('lehnt ungültige Token ab', async () => {
    await expect(decryptAssignment('')).rejects.toThrow();
    await expect(decryptAssignment('abc')).rejects.toThrow();
    await expect(decryptAssignment('a.b')).rejects.toThrow();
    await expect(decryptAssignment('a.b.c.d')).rejects.toThrow();
    await expect(decryptAssignment('!!!!.!!!!.!!!!')).rejects.toThrow();
  });

  it('erkennt Manipulation des Chiffretexts (GCM-Authentifizierung)', async () => {
    const token = await encryptAssignment('Bob');
    const [iv, key, ct] = token.split('.');
    // Letztes Zeichen des Chiffretexts verändern.
    const corrupted = ct.slice(0, -2) + (ct.endsWith('A') ? 'B' : 'A');
    await expect(decryptAssignment([iv, key, corrupted].join('.'))).rejects.toThrow();
  });
});
