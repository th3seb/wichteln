import { useEffect, useState } from 'react';
import {
  ApiError,
  clearSession,
  createParty,
  loadSession,
  logout,
  savePartyKey,
  saveSession,
  type SessionInfo,
} from '../lib/api';
import { newPartyKey } from '../lib/partyCrypto';
import { adminHash, inviteHash, toFullUrl } from '../lib/partyLinks';
import PartyAuthCard from './PartyAuthCard';
import PartyLinkBox from './PartyLinkBox';

/** Eine lokal gespeicherte Party-Referenz (nur für die Verwaltung in diesem Browser). */
interface MyParty {
  id: string;
  title: string;
  partyKey: string;
  createdAt: number;
  expiresAt: number;
}

const MYPARTIES_KEY = 'wichtel.myparties.v1';

function loadMyParties(): MyParty[] {
  try {
    const raw = localStorage.getItem(MYPARTIES_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as MyParty[];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (p) =>
        typeof p.id === 'string' &&
        typeof p.title === 'string' &&
        typeof p.partyKey === 'string' &&
        typeof p.createdAt === 'number' &&
        typeof p.expiresAt === 'number',
    );
  } catch {
    return [];
  }
}

function saveMyParties(parties: MyParty[]) {
  try {
    localStorage.setItem(MYPARTIES_KEY, JSON.stringify(parties));
  } catch {
    /* Speicher voll o. ä. – Listenanzeige entfällt, Links bleiben trotzdem nutzbar. */
  }
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Der „🎉 Party“-Tab: Konto-Anmeldung, eigene Parteien verwalten,
 * neue Parteien erstellen und Links teilen.
 *
 * Hinweis: Die Party-Liste liegt in diesem Browser (localStorage) – die
 * Party selbst gehört dem Konto und ist über jeden Admin-Link erreichbar.
 */
export default function PartyHome() {
  const [session, setSession] = useState<SessionInfo | null>(() => loadSession());
  const [myParties, setMyParties] = useState<MyParty[]>(() => loadMyParties());
  const [title, setTitle] = useState('');
  const [days, setDays] = useState(30);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<MyParty | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    saveMyParties(myParties);
  }, [myParties]);

  if (!session) {
    return (
      <PartyAuthCard
        onLoggedIn={(s) => {
          saveSession(s);
          setSession(s);
        }}
      />
    );
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating || !session) return;
    setError(null);
    setCreating(true);
    try {
      const party = await createParty(session.token, title.trim() || undefined, days);
      const entry: MyParty = {
        id: party.id,
        title: party.title,
        partyKey: newPartyKey(),
        createdAt: party.createdAt,
        expiresAt: party.expiresAt,
      };
      // Den Key zusätzlich im „wichtel.partykey:"-Speicher ablegen, damit die
      // Admin-Ansicht ihn auch ohne Key im URL-Fragment finden kann.
      savePartyKey(party.id, entry.partyKey);
      setMyParties((prev) => [entry, ...prev]);
      setCreated(entry);
      setTitle('');
      setDays(30);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verbindung zur Party-API fehlgeschlagen.');
    } finally {
      setCreating(false);
    }
  };

  const handleLogout = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await logout(session.token);
    } catch {
      /* Sitzung läuft serverseitig ohnehin nach 12 h ab. */
    }
    clearSession();
    setSession(null);
    setLeaving(false);
  };

  const removeLocal = (id: string) => {
    setMyParties((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <>
      {session.emailConfirmed === false && (
        <section className="card">
          <h2>📧 E-Mail noch nicht bestätigt</h2>
          <p className="hint">
            Wir haben dir eine E-Mail mit einem Bestätigungslink geschickt. Öffne den
            Link, um deine Adresse zu verifizieren (nötig z.&nbsp;B. für ein
            Passwort-Reset).
          </p>
        </section>
      )}

      {created && (
        <section className="card">
          <h2>🎉 Neue Party erstellt!</h2>
          <p className="hint">
            Teile den Einladungslink mit deinen Wichtel-Gästen. Sie brauchen kein Konto.
          </p>
          <PartyLinkBox
            label="Einladungslink"
            url={toFullUrl(inviteHash(created.id, created.partyKey))}
            hint="Jede:r Gast sieht die Party und meldet sich mit Name und (optional) Notiz an."
          />
          <PartyLinkBox
            label="Dein Admin-Link"
            url={toFullUrl(adminHash(created.id, created.partyKey))}
            hint="Link zum Verwalten: Teilnehmer:innen, Einstellungen, Ziehung starten. Lohnt sich zum Merken!"
          />
        </section>
      )}

      <section className="card">
        <h2>Neue Party anlegen</h2>
        {error && <div className="alert error">{error}</div>}
        <form onSubmit={handleCreate}>
          <label className="field">
            <span>Titel (optional)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="z. B. Büroteam 2026"
            />
          </label>
          <label className="field">
            <span>Laufzeit in Tagen</span>
            <input
              type="number"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              min={1}
              max={365}
              required
            />
          </label>
          <button type="submit" className="btn primary" disabled={creating}>
            {creating ? 'Wird angelegt …' : '🎄 Party erstellen'}
          </button>
        </form>
        <p className="hint">
          Nach Ablauf der Laufzeit wird die Party automatisch entfernt.
        </p>
      </section>

      {myParties.length > 0 && (
        <section className="card">
          <h2>Eine Party in diesem Browser</h2>
          <ul className="participant-list">
            {myParties.map((p) => {
              const expired = p.expiresAt < Date.now();
              return (
                <li key={p.id} className={`row${expired ? ' absent' : ''}`}>
                  <div className="row-main">
                    <strong>{p.title || 'Ohne Titel'}</strong>
                    <div className="hint">
                      bis {formatDate(p.expiresAt)}
                      {expired ? ' · abgelaufen' : ''}
                    </div>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        window.location.hash = adminHash(p.id, p.partyKey);
                      }}
                    >
                      Öffnen
                    </button>
                    <button
                      type="button"
                      className="btn icon"
                      title="Nur aus dieser Liste entfernen (Party bleibt bestehen)"
                      onClick={() => removeLocal(p.id)}
                    >
                      ✕
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="hint">
            „Entfernen“ löscht nur den Eintrag in diesem Browser – die Party selbst
            existiert weiterhin (verwaltbar über jeden gespeicherten Admin-Link).
          </p>
        </section>
      )}

      <section className="card">
        <h2>Angemeldet als {session.username}</h2>
        <div className="btn-row">
          <button type="button" className="btn danger-ghost" onClick={handleLogout} disabled={leaving}>
            {leaving ? 'Abmeldung …' : 'Abmelden'}
          </button>
        </div>
      </section>
    </>
  );
}
