import { useState } from 'react';
import { ApiError, confirmEmail, loadSession, saveSession } from '../lib/api';
import { CONFIRM_TOKEN_RE } from '../lib/partyLinks';
import Snowfall from './Snowfall';

interface Props {
  /** Bestätigungs-Token aus dem URL-Fragment (64 hex). */
  token: string;
}

/**
 * E-Mail-Bestätigungs-Seite (Route #/confirm/<token>).
 * Wird über den Link aus der Bestätigungs-E-Mail nach der Registrierung
 * erreicht; bestätigt die E-Mail-Adresse des Kontos, für das das Token
 * ausgestellt wurde.
 */
export default function PartyConfirm({ token }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const invalidLink = !CONFIRM_TOKEN_RE.test(token);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || done) return;
    setBusy(true);
    setError(null);
    try {
      await confirmEmail(token);
      // Falls in diesem Browser eine Sitzung läuft: ihren Bestätigungsstatus
      // aktualisieren, damit die Hinweis-Leiste auf der Party-Seite verschwindet.
      const session = loadSession();
      if (session) {
        saveSession({ ...session, emailConfirmed: true });
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Bestätigung fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app party-page">
      <Snowfall />
      <div className="card party-card">
        <h1>📧 E-Mail bestätigen</h1>

        {invalidLink ? (
          <>
            <div className="alert error" role="alert">
              Dieser Link ist ungültig oder wurde verändert. Bitte nutze den Bestätigungs-Link
              aus der E-Mail.
            </div>
            <div className="btn-row">
              <a className="btn" href="#">
                Zur Haupt-App
              </a>
            </div>
          </>
        ) : done ? (
          <>
            <div className="alert ok" role="status">
              Deine E-Mail-Adresse wurde bestätigt.
            </div>
            <div className="btn-row">
              <a className="btn primary" href="#/party">
                Zur Party-Anmeldung
              </a>
            </div>
          </>
        ) : (
          <>
            <p className="hint">
              Bestätige deine E-Mail-Adresse, damit wir dich (z. B. für ein Passwort-Reset)
              sicher erreichen können.
            </p>
            <form onSubmit={submit}>
              <div className="btn-row">
                <button className="btn primary" type="submit" disabled={busy}>
                  {busy ? 'Wird bestätigt …' : 'E-Mail jetzt bestätigen'}
                </button>
              </div>
              {error && (
                <div className="alert error" role="alert">
                  {error}
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}
