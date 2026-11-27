/**
 * Wichtel-Auslosungslogik – vollständig unabhängig von der UI.
 *
 * Regeln:
 *  - Niemand darf sich selbst ziehen.
 *  - Jede Person wird genau einmal als Geschenk-Empfänger gezogen.
 *  - Zufallsquelle ist ausschließlich crypto.getRandomValues()
 *    (keine Math.random()), damit die Ziehung kryptografisch fair ist.
 */

/** drawerId -> recipientId */
export type Assignment = Record<string, string>;

/** Fehler mit verständlicher, anzeigbarer Meldung für die UI. */
export class DrawError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DrawError';
  }
}

const UINT32_MAX_PLUS_ONE = 0x100000000;

/**
 * Gleichverteiltes Zufallsint in [0, maxExclusive) via crypto.getRandomValues().
 * Verwirft per Rejection Sampling, um Modulo-Bias zu vermeiden.
 */
export function secureRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new DrawError('Zufallsbereich muss eine positive ganze Zahl sein.');
  }
  const limit = UINT32_MAX_PLUS_ONE - (UINT32_MAX_PLUS_ONE % maxExclusive);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const x = buf[0];
    if (x < limit) return x % maxExclusive;
  }
}

/** Zufällige Permutation von 0..n-1 (Fisher-Yates mit kryptografischem Zufall). */
function randomPermutation(n: number): number[] {
  const perm = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  return perm;
}

/**
 * Zufällige Derangement: Permutation ohne Fixpunkte.
 *
 * Vorgehen: zufällige Permutation ziehen und solange wiederholen, bis kein
 * Fixpunkt (Selbstziehung) vorhanden ist. Da der Anteil der Derangements
 * gegen 1/e konvergiert, sind im Mittel etwa 2,7 Versuche nötig – das ist
 * vernachlässigbar schnell und ergibt eine *gleichmäßige* Verteilung über
 * alle gültigen Ziehungen.
 */
function randomDerangement(n: number): number[] {
  for (;;) {
    const perm = randomPermutation(n);
    if (perm.every((value, index) => value !== index)) return perm;
  }
}

/**
 * Löst die Wichtel-Ziehung für die gegebenen Teilnehmer-ID-Listen-Elemente.
 *
 * @throws DrawError mit verständlicher Meldung, wenn die Auslosung unmöglich ist
 *         (weniger als zwei Teilnehmer, doppelte IDs).
 */
export function drawWichtel(participantIds: readonly string[]): Assignment {
  const ids = [...participantIds];
  if (ids.length < 2) {
    throw new DrawError(
      'Für eine Wichtel-Auslosung werden mindestens zwei Teilnehmer benötigt. ' +
        'Bitte füge noch mindestens eine Person hinzu.',
    );
  }
  if (new Set(ids).size !== ids.length) {
    throw new DrawError('Teilnehmer-IDs dürfen sich nicht wiederholen.');
  }

  const derangement = randomDerangement(ids.length);
  const assignment: Assignment = {};
  ids.forEach((id, i) => {
    assignment[id] = ids[derangement[i]];
  });
  return assignment;
}

/**
 * Prüft eine Zuordnung gegen alle Wichtel-Regeln.
 * @returns Liste von Problemen (leer, wenn alles korrekt ist).
 */
export function validateAssignment(
  participantIds: readonly string[],
  assignment: Assignment,
): string[] {
  const problems: string[] = [];
  const ids = [...participantIds];

  if (ids.length < 2) {
    problems.push('Es müssen mindestens zwei Teilnehmer vorhanden sein.');
    return problems;
  }

  const recipients: string[] = [];
  for (const id of ids) {
    const recipient = assignment[id];
    if (recipient === undefined) {
      problems.push(`Es fehlt eine Zuordnung für „${id}“.`);
    } else {
      recipients.push(recipient);
      if (recipient === id) problems.push(`„${id}“ hat sich selbst gezogen.`);
      if (!ids.includes(recipient)) problems.push(`Unbekannte Zielperson „${recipient}“.`);
    }
  }
  if (new Set(recipients).size !== recipients.length) {
    problems.push('Nicht jede Person wurde genau einmal gezogen.');
  }
  return problems;
}
