import { useState } from 'react';
import { ApiError, resetPassword } from '../lib/api';
import { RESET_TOKEN_RE } from '../lib/partyLinks';
import Snowfall from './Snowfall';

interface Props {
  /** Reset-Token aus dem URL-Fragment (64 hex). */
  token: string;
}

/**
 * Passwort-Reset-Seite (Route #/reset/<token>).
 * Wird über den Link aus der Reset-E-Mail erreicht; setzt das Passwort des
 * Kontos, für das das Token ausgestellt wurde.
 */
export default function PartyReset({ token }: Props) {
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const invalidLink = !RESET_TOKEN_RE.test(token);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || done) return;
    if (password.length < 8) {
      setError('Das Passwort muss mindestens 8 Zeichen lang sein.');
      return;
    }
    if (password !== password2) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Reset fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app party-page">
      <Snowfall />
      <div className="card party-card">
        <h1>🔑 Neues Passwort setzen</h1>

        {invalidLink ? (
          <>
            <div className="alert error" role="alert">
              Dieser Link ist ungültig oder wurde verändert. Bitte nutze den Reset-Link aus der
              E-Mail.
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
              Das Passwort wurde geändert. Du kannst dich jetzt mit dem neuen Passwort anmelden.
            </div>
            <div className="btn-row">
              <a className="btn primary" href="#/party">
                Zur Party-Anmeldung
              </a>
            </div>
          </>
        ) : (
          <>
            <p className="hint">Wähle ein neues Passwort für dein Konto (mindestens 8 Zeichen).</p>
            <form onSubmit={submit}>
              <label className="field">
                <span>Neues Passwort</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Passwort wiederholen</span>
                <input
                  type="password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <div className="btn-row">
                <button className="btn primary" type="submit" disabled={busy}>
                  {busy ? 'Wird gespeichert …' : 'Passwort ändern'}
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
