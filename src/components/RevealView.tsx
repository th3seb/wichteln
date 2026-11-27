import { useEffect, useState } from 'react';
import { decryptAssignment, supportsWebCrypto } from '../lib/crypto';
import Snowfall from './Snowfall';

/**
 * Anzeige für einen persönlichen, verschlüsselten Link (#/view/<token>).
 * Der Token enthält Schlüssel + IV + Chiffretext im URL-Fragment; die
 * Entschlüsselung passiert komplett im Browser des Empfängers.
 */
export default function RevealView({ token }: { token: string }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let active = true;
    if (!supportsWebCrypto()) {
      // Kein Secure Context (z. B. Plain-HTTP an einer LAN-IP): crypto.subtle
      // fehlt und der Token kann hier nicht entschlüsselt werden.
      setError(
        'Dieser Link kann hier nicht geöffnet werden: Die Entschlüsselung benötigt HTTPS, diese App wird aber über HTTP ausgeliefert.',
      );
      return;
    }
    decryptAssignment(token)
      .then((n) => {
        if (active) setName(n);
      })
      .catch(() => {
        if (active) setError('Dieser Link ist ungültig oder wurde verändert.');
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="app reveal-page">
      <Snowfall />
      <div className="card reveal-card">
        <h1>🎄 Dein Wichtel</h1>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {!error && name === null && <p className="hint">Zuteilung wird geöffnet …</p>}

        {!error && name !== null && (
          <>
            {!hidden ? (
              <>
                <p className="reveal-label">Du schenkst für</p>
                <p className="reveal-name">🎁 {name}</p>
                <button className="btn" onClick={() => setHidden(true)}>
                  🙈 Verbergen
                </button>
              </>
            ) : (
              <>
                <p className="hint">Die Zuteilung ist verborgen.</p>
                <button className="btn" onClick={() => setHidden(false)}>
                  Zuteilung wieder anzeigen
                </button>
              </>
            )}
            <p className="hint">
              Dieser Link zeigt nur deine persönliche Zuteilung. Ohne diesen Link kann niemand
              sie sehen – der Schlüssel bleibt in der Adresszeile und wird nicht an einen Server
              gesendet.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
