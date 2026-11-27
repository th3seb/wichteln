import type { Assignment } from './draw';

export interface Participant {
  id: string;
  name: string;
  /** true, wenn die Person bei der Auslosung nicht anwesend ist. */
  absent: boolean;
}

const PARTICIPANTS_KEY = 'wichtel.participants.v1';
const ASSIGNMENT_KEY = 'wichtel.assignment.v1';

function safeParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadParticipants(): Participant[] {
  const data = safeParse(localStorage.getItem(PARTICIPANTS_KEY));
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (p): p is Participant =>
        typeof p === 'object' &&
        p !== null &&
        typeof (p as Participant).id === 'string' &&
        typeof (p as Participant).name === 'string',
    )
    .map((p) => ({ ...p, absent: Boolean(p.absent) }));
}

export function saveParticipants(participants: Participant[]): void {
  localStorage.setItem(PARTICIPANTS_KEY, JSON.stringify(participants));
}

export function loadAssignment(): Assignment | null {
  const data = safeParse(localStorage.getItem(ASSIGNMENT_KEY));
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const obj = data as Record<string, unknown>;
  if (Object.values(obj).some((v) => typeof v !== 'string')) return null;
  return obj as Assignment;
}

export function saveAssignment(assignment: Assignment): void {
  localStorage.setItem(ASSIGNMENT_KEY, JSON.stringify(assignment));
}

export function clearAssignment(): void {
  localStorage.removeItem(ASSIGNMENT_KEY);
}
