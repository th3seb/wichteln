import { useState } from 'react';
import type { Participant } from '../lib/storage';
import { makeId } from '../lib/uuid';

interface Props {
  participants: Participant[];
  onChange: (next: Participant[]) => void;
}

export default function ParticipantsView({ participants, onChange }: Props) {
  const [newName, setNewName] = useState('');

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    onChange([...participants, { id: makeId(), name, absent: false }]);
    setNewName('');
  };

  const rename = (id: string, name: string) => {
    onChange(participants.map((p) => (p.id === id ? { ...p, name } : p)));
  };

  const toggleAbsent = (id: string) => {
    onChange(participants.map((p) => (p.id === id ? { ...p, absent: !p.absent } : p)));
  };

  const remove = (id: string) => {
    onChange(participants.filter((p) => p.id !== id));
  };

  const absentCount = participants.filter((p) => p.absent).length;

  return (
    <section className="card">
      <h2>Teilnehmer</h2>

      <div className="add-row">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="Name eingeben …"
          aria-label="Neue Teilnehmerin oder neuer Teilnehmer"
        />
        <button className="btn primary" onClick={add} disabled={!newName.trim()}>
          Hinzufügen
        </button>
      </div>

      {participants.length === 0 ? (
        <p className="empty">Noch niemand dabei – füge oben die erste Person hinzu. 👇</p>
      ) : (
        <ul className="participant-list">
          {participants.map((p) => (
            <li key={p.id} className={p.absent ? 'row absent' : 'row'}>
              <input
                className="name-input"
                value={p.name}
                onChange={(e) => rename(p.id, e.target.value)}
                aria-label={`Name von ${p.name} umbenennen`}
              />
              <label className="switch" title="Abwesend markieren">
                <input type="checkbox" checked={p.absent} onChange={() => toggleAbsent(p.id)} />
                <span className="slider" />
                <span className="switch-label">Abwesend</span>
              </label>
              <button
                className="btn icon"
                onClick={() => remove(p.id)}
                aria-label={`${p.name} entfernen`}
                title="Entfernen"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      {participants.length > 0 && (
        <p className="hint">
          {participants.length} Teilnehmer
          {absentCount > 0 ? ` · ${absentCount} abwesend` : ''}
        </p>
      )}
    </section>
  );
}
