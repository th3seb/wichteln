import { describe, expect, it } from 'vitest';

import { validateAssignment } from './validate.js';

describe('validateAssignment', () => {
  it('akzeptiert eine gültige Zuteilung (2 Personen, Tausch)', () => {
    const problems = validateAssignment(['a', 'b'], { a: 'b', b: 'a' });
    expect(problems).toEqual([]);
  });

  it('akzeptiert eine gültige Zuteilung (4 Personen, Zyklus)', () => {
    const problems = validateAssignment(['a', 'b', 'c', 'd'], {
      a: 'c',
      b: 'a',
      c: 'd',
      d: 'b',
    });
    expect(problems).toEqual([]);
  });

  it('verlangt mindestens zwei Teilnehmer', () => {
    expect(validateAssignment(['a'], { a: 'a' })).toContain('min-two-participants');
    expect(validateAssignment([], {})).toContain('min-two-participants');
  });

  it('erkennt Selbstziehungen', () => {
    expect(validateAssignment(['a', 'b'], { a: 'a', b: 'a' })).toContain('self-draw');
  });

  it('erkennt fehlende Zuordnungen', () => {
    expect(validateAssignment(['a', 'b', 'c'], { a: 'b', b: 'c' })).toContain('missing-assignment');
  });

  it('erkennt unbekannte Empfänger', () => {
    expect(validateAssignment(['a', 'b'], { a: 'b', b: 'x' })).toContain('unknown-recipient');
  });

  it('erkennt nicht-bijektive Zuordnungen (zwei auf denselben Empfänger)', () => {
    expect(validateAssignment(['a', 'b', 'c'], { a: 'b', b: 'b', c: 'a' })).toContain('not-bijective');
  });

  it('erkennt leere/ungültige Empfänger-Werte', () => {
    expect(validateAssignment(['a', 'b'], { a: 'b', b: '' })).toContain('invalid-assignment');
  });

  it('verlangt KEINE Schlüssel, die nicht zu Teilnehmern gehören (Extrataugen werden ignoriert)', () => {
    // Extrataugen außerhalb der Teilnehmerliste sind egal – nur die
    // Teilnehmer-Keys sind relevant.
    const problems = validateAssignment(['a', 'b'], { a: 'b', b: 'a', extra: 'a' });
    expect(problems).toEqual([]);
  });
});
