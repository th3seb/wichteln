import { useState } from 'react';
import type { Assignment } from '../lib/draw';
import type { Participant } from '../lib/storage';
import AbsentCard from './AbsentCard';
import PassThePhone from './PassThePhone';

interface Props {
  participants: Participant[];
  assignment: Assignment | null;
  onRedraw: () => void;
  onClear: () => void;
}

function isStale(participants: Participant[], assignment: Assignment): boolean {
  const ids = participants.map((p) => p.id);
  if (ids.length !== Object.keys(assignment).length) return true;
  return !ids.every((id) => id in assignment);
}

export default function DrawView({ participants, assignment, onRedraw, onClear }: Props) {
  const [error, setError] = useState<string | null>(null);

  const present = participants.filter((p) => !p.absent);
  const absent = participants.filter((p) => p.absent);
  const stale = assignment !== null && isStale(participants, assignment);
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? 'Unbekannt';

  const handleDraw = () => {
    try {
      onRedraw();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Die Auslosung ist fehlgeschlagen.');
    }
  };

  if (!assignment) {
    return (
      <section className="card">
        <h2>Auslosung</h2>
        <p>
          {participants.length < 2
            ? 'Es müssen mindestens zwei Teilnehmer angelegt sein, bevor ausgelost werden kann.'
            : `${participants.length} Teilnehmer bereit. Niemand zieht sich selbst – und jede Person wird genau einmal gezogen.`}
        </p>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <button className="btn draw" onClick={handleDraw}>
          🎲 Wichtel auslosen
        </button>
      </section>
    );
  }

  return (
    <section className="card">
      <h2>Auslosung</h2>

      {stale ? (
        <>
          <div className="alert warn" role="alert">
            Die Teilnehmerliste hat sich seit der Auslosung geändert. Die alte Ziehung ist
            veraltet – bitte neu auslosen.
          </div>
          <button className="btn draw" onClick={handleDraw}>
            🎲 Neu auslosen
          </button>
          <div className="actions-row">
            <button
              className="btn danger-ghost"
              onClick={() => {
                if (confirm('Auslosung wirklich löschen?')) onClear();
              }}
            >
              🗑 Auslosung löschen
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="alert ok">
            Die Auslosung ist fertig. Die komplette Zuteilungsliste wird hier bewusst nicht
            angezeigt.
          </div>

          {absent.length > 0 && (
            <div>
              <h3>📮 Abwesende – persönlicher Link &amp; QR-Code</h3>
              <p className="hint">
                Jede abwesende Person bekommt einen eigenen verschlüsselten Link. Nur wer den
                Link hat, sieht die eigene Zuteilung.
              </p>
              {absent.map((p) => (
                <AbsentCard key={p.id} name={p.name} recipientName={nameOf(assignment[p.id])} />
              ))}
            </div>
          )}

          {present.length > 0 && (
            <div>
              <h3>📱 Anwesende – Gerät weitergeben</h3>
              <p className="hint">
                Jede Person tippt auf ihren Namen, liest die eigene Zuteilung und gibt das Gerät
                weiter.
              </p>
              <PassThePhone
                items={present.map((p) => ({
                  id: p.id,
                  name: p.name,
                  recipientName: nameOf(assignment[p.id]),
                }))}
              />
            </div>
          )}

          <div className="actions-row">
            <button
              className="btn ghost"
              onClick={() => {
                if (confirm('Neu auslosen? Die aktuelle Ziehung wird ersetzt.')) handleDraw();
              }}
            >
              🔀 Neu auslosen
            </button>
            <button
              className="btn danger-ghost"
              onClick={() => {
                if (confirm('Auslosung wirklich löschen?')) onClear();
              }}
            >
              🗑 Auslosung löschen
            </button>
          </div>
        </>
      )}
    </section>
  );
}
