/**
 * Server-seitige Validierung der Zuteilung beim Start der Ziehung.
 *
 * Die Ziehung selbst läuft im Browser des Admins (draw.ts). Der Worker
 * prüft hier unabhängig, ob die übergebene Zuordnung alle Wichtel-Regeln
 * erfüllt, bevor er sie speichert. Bewusst NICHT von der App-Quelle
 * abhängig, damit Worker und App getrennt versioniert werden können.
 */

/**
 * @returns Liste von Problemen (leer, wenn die Zuordnung gültig ist).
 * Regeln: mindestens zwei Teilnehmer, bijektiv (jede Person genau einmal
 * Empfänger), keine Selbstziehung, alle Zielpersonen bekannt.
 */
export function validateAssignment(
  participantIds: readonly string[],
  assignment: Record<string, string>,
): string[] {
  const problems: string[] = [];
  const ids = [...participantIds];

  if (ids.length < 2) {
    problems.push('min-two-participants');
    return problems;
  }

  const recipients: string[] = [];
  for (const id of ids) {
    const recipient = assignment[id];
    if (recipient === undefined) {
      problems.push('missing-assignment');
      continue;
    }
    if (typeof recipient !== 'string' || recipient.length === 0) {
      problems.push('invalid-assignment');
      continue;
    }
    recipients.push(recipient);
    if (recipient === id) problems.push('self-draw');
    if (!ids.includes(recipient)) problems.push('unknown-recipient');
  }

  if (new Set(recipients).size !== recipients.length) {
    problems.push('not-bijective');
  }

  return problems;
}
