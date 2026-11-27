import { useState } from 'react';
import {
  ApiError,
  login,
  registerAccount,
  requestPasswordReset,
  saveSession,
  type SessionInfo,
} from '../lib/api';

type Mode = 'login' | 'register' | 'forgot';

interface Props {
  /** Wird mit der neuen Sitzung aufgerufen (nach Login/Registrierung). */
  onLoggedIn: (session: SessionInfo) => void;
}

/**
 * Login- und Registrierungsformular für Party-Admins (echtes Konto).
 * Enthält zusätzlich „Passwort vergessen“ (E-Mail-Reset via API).
 */
export default function PartyAuthCard({ onLoggedIn }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
    setPassword('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const session = await login(username.trim(), password);
        saveSession(session);
        onLoggedIn(session);
      } else if (mode === 'register') {
        await registerAccount(username.trim(), password, email.trim() || undefined);
        const session = await login(username.trim(), password);
        saveSession(session);
        onLoggedIn(session);
      } else {
        await requestPasswordReset(username.trim());
        setInfo(
          'Falls es ein Konto mit diesem Benutzernamen und einer E-Mail-Adresse gibt, ' +
            'wurde ein Reset-Link gesendet.',
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verbindung zur Party-API fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card auth-card">
      <h2>🎉 Party-Verwaltung</h2>
      <p className="hint">
        Einladungen und Verwaltung laufen über ein Konto. Deine Wichtel-Gäste brauchen <strong>kein</strong>{' '}
        Konto – sie öffnen einfach den Einladungslink.
      </p>

      {mode !== 'forgot' && (
        <div className="auth-modes">
          <button
            type="button"
            className={mode === 'login' ? 'active' : ''}
            onClick={() => switchMode('login')}
          >
            Anmelden
          </button>
          <button
            type="button"
            className={mode === 'register' ? 'active' : ''}
            onClick={() => switchMode('register')}
          >
            Konto erstellen
          </button>
        </div>
      )}

      <form onSubmit={submit}>
        <label className="field">
          <span>Benutzername</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            required
            minLength={3}
            maxLength={32}
          />
        </label>

        {mode !== 'forgot' && (
          <label className="field">
            <span>Passwort (mind. 8 Zeichen)</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={8}
              maxLength={128}
            />
          </label>
        )}

        {mode === 'register' && (
          <label className="field">
            <span>E-Mail (optional, für Passwort-Reset)</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="name@beispiel.de"
              maxLength={254}
            />
          </label>
        )}

        {error && <div className="alert error">{error}</div>}
        {info && <div className="alert ok">{info}</div>}

        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? 'Einen Moment …' : mode === 'login' ? 'Anmelden' : mode === 'register' ? 'Konto erstellen' : 'Reset-Link anfordern'}
        </button>
      </form>

      {mode !== 'forgot' ? (
        <p className="auth-alt">
          <button type="button" className="link-btn" onClick={() => switchMode('forgot')}>
            Passwort vergessen?
          </button>
        </p>
      ) : (
        <p className="auth-alt">
          <button type="button" className="link-btn" onClick={() => switchMode('login')}>
            ← Zurück zur Anmeldung
          </button>
        </p>
      )}
    </section>
  );
}
