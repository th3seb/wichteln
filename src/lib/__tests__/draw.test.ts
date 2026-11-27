import { describe, expect, it } from 'vitest';
import { DrawError, drawWichtel, secureRandomInt, validateAssignment } from '../draw';

describe('secureRandomInt', () => {
  it('liefert nur ganze Zahlen in [0, bound)', () => {
    for (let i = 0; i < 2000; i++) {
      const v = secureRandomInt(10);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(10);
    }
  });

  it('verteilt Werte grob gleichmäßig (kein offensichtlicher Bias)', () => {
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) counts[secureRandomInt(10)]++;
    for (const c of counts) {
      // Erwartung 2000 pro Wert; Toleranz ±30% (sehr locker, nur Bias-Fangnetz)
      expect(c).toBeGreaterThan(1400);
      expect(c).toBeLessThan(2600);
    }
  });

  it('wirft bei ungültigem Bereich', () => {
    expect(() => secureRandomInt(0)).toThrow(DrawError);
    expect(() => secureRandomInt(1.5)).toThrow(DrawError);
    expect(() => secureRandomInt(-3)).toThrow(DrawError);
  });

  it('liefert bei bound=1 immer 0', () => {
    for (let i = 0; i < 50; i++) expect(secureRandomInt(1)).toBe(0);
  });
});

describe('drawWichtel', () => {
  it('verweigert die Auslosung mit weniger als zwei Teilnehmern', () => {
    expect(() => drawWichtel([])).toThrow(DrawError);
    expect(() => drawWichtel(['a'])).toThrow(DrawError);
  });

  it('liefert bei genau zwei Teilnehmern den Tausch', () => {
    const a = drawWichtel(['a', 'b']);
    expect(a).toEqual({ a: 'b', b: 'a' });
  });

  it('erzeugt gültige Ziehungen für verschiedene Größen', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 10, 12, 25]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      for (let t = 0; t < 150; t++) {
        const a = drawWichtel(ids);
        expect(validateAssignment(ids, a), `n=${n}, Lauf ${t}`).toEqual([]);
      }
    }
  });

  it('erzeugt bei drei Teilnehmern beide möglichen Ziehungen', () => {
    const seen = new Set<string>();
    for (let t = 0; t < 400; t++) {
      const a = drawWichtel(['a', 'b', 'c']);
      seen.add(JSON.stringify(a));
    }
    // Es gibt genau zwei gültige Ziehungen: a→b,b→c,c→a und a→c,c→b,b→a.
    expect(seen).toEqual(
      new Set([
        JSON.stringify({ a: 'b', b: 'c', c: 'a' }),
        JSON.stringify({ a: 'c', b: 'a', c: 'b' }),
      ]),
    );
  });

  it('verteilt Ziehungen bei vier Teilnehmern nicht auf nur eine', () => {
    const seen = new Set<string>();
    for (let t = 0; t < 300; t++) {
      seen.add(JSON.stringify(drawWichtel(['a', 'b', 'c', 'd'])));
    }
    // Es gibt 9 gültige Ziehungen; 300 Versuche treffen praktisch alle.
    expect(seen.size).toBeGreaterThanOrEqual(7);
  });
});

describe('validateAssignment', () => {
  it('erkennt Selbstziehungen', () => {
    const problems = validateAssignment(['a', 'b', 'c'], { a: 'a', b: 'c', c: 'b' });
    expect(problems.some((p) => p.includes('a'))).toBe(true);
  });

  it('erkennt doppelte Empfänger', () => {
    const problems = validateAssignment(['a', 'b', 'c'], { a: 'b', b: 'b', c: 'a' });
    expect(problems.some((p) => p.includes('genau einmal'))).toBe(true);
  });

  it('akzeptiert eine korrekte Ziehung', () => {
    expect(validateAssignment(['a', 'b', 'c'], { a: 'b', b: 'c', c: 'a' })).toEqual([]);
  });
});
