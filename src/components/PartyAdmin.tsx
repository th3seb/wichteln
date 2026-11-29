import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ApiError,
  deleteParty,
  getParty,
  loadPartyKey,
  loadSession,
  savePartyKey,
  startParty,
  updateParty,
  type PublicParty,
  type SessionInfo,
} from '../lib/api';
import { decryptNote, isValidPartyKey } from '../lib/partyCrypto';
import { drawWichtel, DrawError } from '../lib/draw';
import { inviteHash, toFullUrl } from '../lib/partyLinks';
import PartyAuthCard from './PartyAuthCard';
import PartyLinkBox from './PartyLinkBox';
import Snowfall from './Snowfall';

interface Props {
  partyId: string;
  /** Party-Key aus dem URL-Fragment (optional). */
  partyKey?: string;
}

const DAY_MS = 86_400_000;

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Admin-Panel einer Party (Route #/admin/<partyId>[/<key>]).
 *
 * Erfordert ein echtes Konto (Login/Registrierung). Der Besitzer kann:
 *  - Einladungslink + QR-Code teilen,
 *  - Teilnehmer:innen und (mit Party-Key) deren verschlüsselte Notizen sehen,
 *  - Titel und Laufzeit ändern,
 *  - die Ziehung starten (wird in diesem Browser mit drawWichtel erzeugt),
 *  - die Party löschen.
 */
export default function PartyAdmin({ partyId, partyKey }: Props) {
  const [session, setSession] = useState<SessionInfo | null>(() => loadSession());

  const [party, setParty] = useState<PublicParty | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notOwner, setNotOwner] = useState(false);
  /** Zuteilungstabelle standardmäßig geblurred – der Admin kann sie einblenden. */
  const [revealAssignments, setRevealAssignments] = useState(false);

  // Party-Key: URL-Fragment hat Vorrang; sonst lokaler Speicher.
  const urlKey = partyKey !== undefined && isValidPartyKey(partyKey) ? partyKey : null;
  const [storedKey, setStoredKey] = useState<string | null>(() => loadPartyKey(partyId));
  const activeKey = urlKey ?? storedKey;

  useEffect(() => {
    if (urlKey !== null && urlKey !== storedKey) {
      savePartyKey(partyId, urlKey);
      setStoredKey(urlKey);
    }
  }, [urlKey, storedKey, partyId]);

  /* ------------------------------- Party laden ---------------------------- */

  useEffect(() => {
    let active = true;
    if (session === null) return;
    setLoading(true);
    setError(null);
    setNotOwner(false);

    getParty(partyId, undefined, session.token)
      .then((result) => {
        if (!active) return;
        // GET ist öffentlich – Besitzerschaft prüfen wir lokal.
        if (result.ownerId !== session.accountId) {
          setNotOwner(true);
          setParty(null);
          return;
        }
        setParty(result);
      })
      .catch((err) => {
        if (!active) return;
        setParty(null);
        setError(err instanceof ApiError ? err.message : 'Party-Server nicht erreichbar. Bitte Verbindung prüfen.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [partyId, session]);

  /* ------------------------- Teilnehmer-Notizen --------------------------- */

  const [notes, setNotes] = useState<Record<string, string | null>>({});

  useEffect(() => {
    if (party === null || activeKey === null) {
      setNotes({});
      return;
    }
    const entries = party.participants.filter((p) => p.noteToken !== undefined);
    if (entries.length === 0) {
      setNotes({});
      return;
    }
    let active = true;
    void Promise.all(
      entries.map((p) =>
        decryptNote(activeKey, p.noteToken as string)
          .then((text) => [p.pid, text] as const)
          .catch(() => [p.pid, null] as const),
      ),
    ).then((pairs) => {
      if (!active) return;
      const map: Record<string, string | null> = {};
      for (const [pid, text] of pairs) map[pid] = text;
      setNotes(map);
    });
    return () => {
      active = false;
    };
  }, [party, activeKey]);

  /* --------------------------- Einladungslink/QR -------------------------- */

  const inviteUrl = activeKey !== null ? toFullUrl(inviteHash(partyId, activeKey)) : null;
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    if (inviteUrl === null) {
      setQr(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(inviteUrl, { width: 340, margin: 1 })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQr(null);
      });
    return () => {
      active = false;
    };
  }, [inviteUrl]);

  /* --------------------------------- Einstellungen ------------------------ */

  const [title, setTitle] = useState('');
  const [days, setDays] = useState(30);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaved, setSettingsSaved] = useState(false);

  useEffect(() => {
    if (party === null) return;
    setTitle(party.title);
    const remaining = Math.max(1, Math.round((party.expiresAt - Date.now()) / DAY_MS));
    setDays(Math.min(365, remaining));
  }, [party]);

  const submitSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (session === null || party === null || savingSettings) return;
    setSavingSettings(true);
    setSettingsError(null);
    setSettingsSaved(false);
    try {
      const updated = await updateParty(session.token, partyId, { title, expiresDays: days });
      setParty(updated);
      setSettingsSaved(true);
      window.setTimeout(() => setSettingsSaved(false), 2000);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setSavingSettings(false);
    }
  };

  /* --------------------------------- Ziehung ------------------------------ */

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const startDraw = async () => {
    if (session === null || party === null || starting) return;
    if (party.participants.length < 2) {
      setStartError('Für die Ziehung werden mindestens zwei Teilnehmer:innen benötigt.');
      return;
    }
    const confirmed = window.confirm(
      `Ziehung für ${party.participants.length} Teilnehmer:innen starten? ` +
        'Danach sind alle Namen fest. Die Zuteilungstabelle bleibt im Admin-Bereich ' +
        'geblurred und wird nur dir (als Besitzer:in) vom Server offenbart.',
    );
    if (!confirmed) return;
    setStarting(true);
    setStartError(null);
    try {
      let assignment;
      try {
        assignment = drawWichtel(party.participants.map((p) => p.pid));
      } catch (err) {
        setStartError(err instanceof DrawError ? err.message : 'Auslosung fehlgeschlagen. Bitte erneut versuchen.');
        setStarting(false);
        return;
      }
      const updated = await startParty(session.token, partyId, assignment);
      setParty(updated);
    } catch (err) {
      setStartError(err instanceof ApiError ? err.message : 'Starten fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setStarting(false);
    }
  };

  /* ---------------------------------- Löschen ------------------------------ */

  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const doDelete = async () => {
    if (session === null || party === null || deleting) return;
    const confirmed = window.confirm(
      `Party „${party.title}“ endgültig löschen? Alle Teilnehmer:innen, Notizen und die ` +
        'Ziehung werden entfernt, Einladungslinks funktionieren nicht mehr. Das kann nicht rückgängig gemacht werden.',
    );
    if (!confirmed) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteParty(session.token, partyId);
      window.location.hash = '';
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Löschen fehlgeschlagen. Bitte erneut versuchen.');
      setDeleting(false);
    }
  };

  /* ---------------------------------- Render ------------------------------- */

  if (session === null) {
    return (
      <div className="app party-page">
        <Snowfall />
        <a href="#" className="party-back">
          ← Zur Haupt-App
        </a>
        <PartyAuthCard onLoggedIn={setSession} />
      </div>
    );
  }

  const nameOf = (pid: string): string =>
    party?.participants.find((p) => p.pid === pid)?.name ?? 'Unbekannt';

  const noteFor = (pid: string): string | null | undefined => notes[pid];

  return (
    <div className="app party-page">
      <Snowfall />
      <a href="#" className="party-back">
        ← Zur Haupt-App
      </a>
      <div className="card party-card">
        <h1>
          🎉 {party?.title ?? '…'} <span className="badge">Admin</span>
        </h1>

        {loading && <p className="hint">Party wird geladen …</p>}

        {error && !loading && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {notOwner && !loading && (
          <div className="alert error" role="alert">
            Diese Party gehört zu einem anderen Konto. Bitte mit dem Konto anmelden, das die Party
            angelegt hat.
          </div>
        )}

        {party && !loading && !notOwner && (
          <>
            <p className="hint">
              {party.expired
                ? '⏰ Abgelaufen – nur noch lesend'
                : party.started
                  ? '🎄 Ziehung ist gestartet'
                  : '🎟️ Anmeldung offen'}{' '}
              · {party.participants.length}{' '}
              {party.participants.length === 1 ? 'Teilnehmer:in' : 'Teilnehmer:innen'} · gültig bis{' '}
              {formatDate(party.expiresAt)}
            </p>

            {/* Einladungslink */}
            <div className="party-section">
              <h3>Einladen</h3>
              {inviteUrl !== null ? (
                <>
                  <PartyLinkBox
                    label="Einladungslink"
                    url={inviteUrl}
                    hint="Link an Teilnehmer:innen weitergeben – ohne Login."
                  />
                  {qr !== null && <img className="qr" src={qr} alt="QR-Code für den Einladungslink" />}
                </>
              ) : (
                <div className="alert warn" role="status">
                  Kein Party-Key in diesem Browser – Einladungslink und QR-Code können nicht angezeigt
                  werden. Nutze einen Admin-Link, der den Key enthält (wird in „Party“ → „Meine
                  Partys“ angezeigt).
                </div>
              )}
            </div>

            {/* Teilnehmerliste */}
            <div className="party-section">
              <h3>Teilnehmer:innen ({party.participants.length})</h3>
              {party.participants.length === 0 ? (
                <p className="hint">Noch keine Teilnehmer:innen – teile den Einladungslink.</p>
              ) : (
                <ul className="participant-list">
                  {party.participants.map((p) => {
                    const note = p.noteToken !== undefined && activeKey !== null ? noteFor(p.pid) : undefined;
                    return (
                      <li key={p.pid} className="row">
                        <div className="row-main">
                          <strong>{p.name}</strong>
                          {note !== undefined && (
                            <p className="hint note-preview">
                              {note === null
                                ? 'Notiz kann nicht entschlüsselt werden.'
                                : note === ''
                                  ? 'Keine Hinweise hinterlassen.'
                                  : `Wünsche: ${note}`}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Einstellungen */}
            <div className="party-section">
              <h3>Einstellungen</h3>
              <form onSubmit={submitSettings}>
                <label className="field">
                  <span>Titel</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={80}
                    placeholder="z. B. Weihnachts-Wichtel 2026"
                  />
                </label>
                <label className="field">
                  <span>Dauer in Tagen (ab jetzt)</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                  />
                </label>
                <div className="btn-row">
                  <button className="btn primary" type="submit" disabled={savingSettings}>
                    {savingSettings ? 'Wird gespeichert …' : settingsSaved ? '✓ Gespeichert' : 'Speichern'}
                  </button>
                </div>
                {settingsError && (
                  <div className="alert error" role="alert">
                    {settingsError}
                  </div>
                )}
              </form>
            </div>

            {/* Ziehung */}
            <div className="party-section">
              <h3>Ziehung</h3>
              {party.started ? (
                <>
                  <div className="alert ok" role="status">
                    Die Ziehung wurde am{' '}
                    {party.startedAt !== null
                      ? new Date(party.startedAt).toLocaleString('de-DE', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '–'}{' '}
                    festgelegt.
                  </div>
                  <div className="btn-row">
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setRevealAssignments((v) => !v)}
                      aria-pressed={revealAssignments}
                    >
                      {revealAssignments ? '🙈 Zuteilungen ausblenden' : '👁️ Zuteilungen einblenden'}
                    </button>
                  </div>
                  <ul
                    className={`participant-list${revealAssignments ? '' : ' assignment-blurred'}`}
                    aria-hidden={!revealAssignments}
                  >
                    {Object.entries(party.assignment ?? {}).map(([from, to]) => (
                      <li key={from} className="row">
                        <div className="row-main">
                          <strong>{nameOf(from)}</strong>
                          <span> → 🎁 {nameOf(to)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {!revealAssignments && (
                    <p className="hint">
                      Die Tabelle ist geblurred, damit die Zuteilung nicht versehentlich
                      mitgelesen wird. Mit „Zuteilungen einblenden“ kannst du sie auf deinem
                      Bildschirm öffnen.
                    </p>
                  )}
                </>
              ) : party.expired ? (
                <p className="hint">Die Party ist abgelaufen – eine Ziehung kann nicht mehr gestartet werden.</p>
              ) : (
                <>
                  <p className="hint">
                    Die Zuteilung wird in diesem Browser erzeugt und auf dem Server gespeichert. Nach
                    dem Start sind die Namen aller Teilnehmer:innen fest.
                  </p>
                  <div className="btn-row">
                    <button className="btn primary" onClick={startDraw} disabled={starting}>
                      {starting ? 'Wird gestartet …' : '🎲 Ziehung starten'}
                    </button>
                  </div>
                  {startError && (
                    <div className="alert error" role="alert">
                      {startError}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Gefahrzone */}
            <div className="party-section danger-zone">
              <h3>Löschen</h3>
              <p className="hint">
                Entfernt die Party endgültig – samt aller Teilnehmer:innen, Notizen und Ziehung.
              </p>
              <div className="btn-row">
                <button className="btn danger-ghost" onClick={doDelete} disabled={deleting}>
                  {deleting ? 'Wird gelöscht …' : '🗑️ Party löschen'}
                </button>
              </div>
              {deleteError && (
                <div className="alert error" role="alert">
                  {deleteError}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
