import { useState } from 'react';

export interface PhoneItem {
  id: string;
  name: string;
  recipientName: string;
}

/**
 * Pass-the-Phone-Modus: Anwesende tippen auf ihren Namen, sehen nur ihre
 * eigene Zuteilung und können die Anzeige wieder verbergen.
 */
export default function PassThePhone({ items }: { items: PhoneItem[] }) {
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const revealed = items.find((i) => i.id === revealedId);

  return (
    <div className="phone">
      <div className="phone-grid">
        {items.map((i) => (
          <button
            key={i.id}
            className="phone-btn"
            aria-pressed={revealedId === i.id}
            onClick={() => setRevealedId(i.id)}
          >
            {i.name}
          </button>
        ))}
      </div>

      {revealed && (
        <div className="reveal-box" role="dialog" aria-label={`Zuteilung für ${revealed.name}`}>
          <p className="reveal-label">Hallo {revealed.name}, dein Wichtel ist:</p>
          <p className="reveal-name">🎁 {revealed.recipientName}</p>
          <button className="btn primary" onClick={() => setRevealedId(null)}>
            🙈 Verbergen
          </button>
          <p className="hint">Danach bitte das Gerät an die nächste Person weitergeben.</p>
        </div>
      )}
    </div>
  );
}
