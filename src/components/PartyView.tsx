import { useEffect, useState } from 'react';
import {
  ApiError,
  getParty,
  joinParty,
  updateParticipant,
  loadParticipantIdentity,
  saveParticipantIdentity,
  type FullParticipant,
  type GetPartyResult,
  type PublicParticipant,
} from '../lib/api';
import { decryptNote, encryptNote, newParticipantId } from '../lib/partyCrypto';
import { supportsWebCrypto } from '../lib/crypto';
import { personalHash, toFullUrl } from '../lib/partyLinks';
import PartyLinkBox from './PartyLinkBox';
import Snowfall from './Snowfall';

interface Props {
  partyId: string;
  /** Party-Key aus dem URL-Fragment – Basis für die Notiz-Verschlüsselung. */
  partyKey: string;
  /** Nur beim persönlichen Link gesetzt. */
  pid?: string;
  token?: string;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function statusLine(party: GetPartyResult): string {
  if (party.expired) return '⏰ Abgelaufen – nur noch lesend';
  if (party.started) return '🎄 Ziehung ist gestartet';
  return '🎟️ Anmeldung offen';
}

/**
 * Teilnehmer-Ansicht (ohne Login) für die Party-Routen:
 *
 *   Einladungslink:    …/#/party/<partyId>/<key>
 *   Persönlicher Link: …/#/party/<partyId>/<key>/<pid>/<token>
 *
 * Wer noch nicht dabei ist, sieht ein Beitrittsformular (Name + Notiz).
 * Wer schon dabei ist (erkennbar am Token im Link oder in diesem Browser),
 * sieht seine eigenen Angaben und – nach dem Start – seinen Wichtel.
 * Notizen werden im Browser verschlüsselt (AES-GCM), bevor sie hochgeladen
 * werden; der Schlüssel kommt ausschließlich aus dem Party-Key im Fragment.
 */
export default function PartyView({ partyId, partyKey, pid, token }: Props) {
  const webCrypto = supportsWebCrypto();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [party, setParty] = useState<GetPartyResult | null>(null);
  const [me, setMe] = useState<FullParticipant | null>(null);
  const [reload, setReload] = useState(0);

  // Beitritts-Formular
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Eigene Angaben bearbeiten
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [myNote, setMyNote] = useState('');
  const [myNoteError, setMyNoteError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Notiz des eigenen Wichtels (nach Start)
  const [wichtelNote, setWichtelNote] = useState<string | null>(null);

  const reloadParty = () => setReload((n) => n + 1);

  /* ------------------------------ Party laden ----------------------------- */

  useEffect(() => {
    let active = true;
    if (!party) setLoading(true);
    setError(null);

    const stored = loadParticipantIdentity(partyId);
    const effectiveToken = token ?? stored?.token;

    getParty(partyId, effectiveToken)
      .then((result) => {
        if (!active) return;
        setParty(result);
        if (result.me) {
          setMe(result.me);
          setEditName(result.me.name);
          // Persönlichen Link zum ersten Mal geöffnet: Identität merken,
          // damit auch der reine Einladungslink später zu „me“ führt.
          if (token && !stored) {
            saveParticipantIdentity(partyId, {
              pid: result.me.pid,
              token: result.me.token,
              name: result.me.name,
            });
          }
        } else {
          setMe(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        setParty(null);
        setMe(null);
        setError(err instanceof ApiError ? err.message : 'Party-Server nicht erreichbar. Bitte Verbindung prüfen.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [partyId, partyKey, token, pid, reload]);

  /* --------------------------- Eigene Notiz lesen ------------------------- */

  useEffect(() => {
    if (!me) {
      setMyNote('');
      setEditNote('');
      setMyNoteError(false);
      return;
    }
    if (!me.noteToken) {
      setMyNote('');
      setEditNote('');
      setMyNoteError(false);
      return;
    }
    if (!webCrypto) {
      setMyNote('');
      setEditNote('');
      setMyNoteError(true);
      return;
    }
    let active = true;
    decryptNote(partyKey, me.noteToken)
      .then((text) => {
        if (active) {
          setMyNote(text);
          setEditNote(text);
          setMyNoteError(false);
        }
      })
      .catch(() => {
        if (active) {
          setMyNote('');
          setEditNote('');
          setMyNoteError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [me, partyKey, webCrypto]);

  /* ------------------------- Wichtel-Notiz lesen -------------------------- */

  // Der Server liefert dem Teilnehmer nur seinen eigenen Eintrag
  // (`myRecipientPid`) – die volle Tabelle sieht nur der Party-Besitzer.
  const recipientPid = party?.started && me ? (party.myRecipientPid ?? undefined) : undefined;
  const recipient: PublicParticipant | undefined =
    recipientPid !== undefined && party
      ? party.participants.find((p) => p.pid === recipientPid)
      : undefined;

  useEffect(() => {
    if (!recipient || !recipient.noteToken || !webCrypto) {
      setWichtelNote(null);
      return;
    }
    let active = true;
    decryptNote(partyKey, recipient.noteToken)
      .then((text) => {
        if (active) setWichtelNote(text);
      })
      .catch(() => {
        if (active) setWichtelNote(null);
      });
    return () => {
      active = false;
    };
  }, [recipient, partyKey, webCrypto]);

  /* --------------------------------- Beitritt ----------------------------- */

  const submitJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (joining) return;
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setJoinError('Bitte gib einen Namen ein.');
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote !== '' && !webCrypto) {
      setJoinError(
        'Notizen werden verschlüsselt und brauchen HTTPS. Diese App läuft aktuell über HTTP – entferne die Notiz oder öffne die App über HTTPS.',
      );
      return;
    }
    setJoining(true);
    setJoinError(null);
    try {
      const stored = loadParticipantIdentity(partyId);
      const myPid = stored?.pid ?? newParticipantId();
      const noteToken = trimmedNote !== '' ? await encryptNote(partyKey, trimmedNote) : undefined;
      const { participant } = await joinParty(partyId, trimmedName, noteToken, myPid);
      saveParticipantIdentity(partyId, {
        pid: participant.pid,
        token: participant.token,
        name: participant.name,
      });
      setMe(participant);
      setEditName(participant.name);
      setName('');
      setNote('');
      reloadParty();
    } catch (err) {
      setJoinError(err instanceof ApiError ? err.message : 'Beitritt fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setJoining(false);
    }
  };

  /* ----------------------------- Angaben ändern --------------------------- */

  const submitSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !me || !party) return;
    if (party.expired) return;
    const trimmedName = editName.trim();
    if (trimmedName.length === 0) {
      setSaveError('Der Name darf nicht leer sein.');
      return;
    }
    const trimmedNote = editNote.trim();
    setSaving(true);
    setSaveError(null);
    try {
      const fields: { name?: string; noteToken?: string } = {};
      // Nach Start ist der Name gesperrt (serverseitig enforced).
      if (!party.started && trimmedName !== me.name) {
        fields.name = trimmedName;
      }
      if (trimmedNote !== myNote) {
        if (trimmedNote !== '' && !webCrypto) {
          setSaveError('Notizen werden verschlüsselt und brauchen HTTPS – diese App läuft aktuell über HTTP.');
          return;
        }
        fields.noteToken = trimmedNote !== '' ? await encryptNote(partyKey, trimmedNote) : '';
      }
      if (fields.name !== undefined || fields.noteToken !== undefined) {
        const { participant } = await updateParticipant(partyId, me.pid, me.token, fields);
        saveParticipantIdentity(partyId, {
          pid: participant.pid,
          token: participant.token,
          name: participant.name,
        });
        setMe(participant);
        setEditName(participant.name);
      }
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
      reloadParty();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setSaving(false);
    }
  };

  /* --------------------------------- Render -------------------------------- */

  const nameLocked = party?.started === true || party?.expired === true;
  const readOnly = party?.expired === true;

  return (
    <div className="app party-page">
      <Snowfall />
      <a href="#" className="party-back">
        ← Zur Haupt-App
      </a>
      <div className="card party-card">
        {loading && <p className="hint">Party wird geladen …</p>}

        {error && !loading && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {!loading && !error && party && (
          <>
            <h1>🎉 {party.title}</h1>
            <p className="hint">
              {statusLine(party)} · {party.participants.length}{' '}
              {party.participants.length === 1 ? 'Teilnehmer:in' : 'Teilnehmer:innen'} · gültig bis{' '}
              {formatDate(party.expiresAt)}
            </p>

            {me ? (
              <div className="party-joined">
                <h3>Deine Angaben</h3>
                {readOnly && (
                  <div className="alert warn" role="status">
                    Diese Party ist abgelaufen – deine Angaben sind nur noch lesend.
                  </div>
                )}
                {myNoteError && (
                  <div className="alert warn" role="status">
                    Deine Notiz kann hier nicht entschlüsselt werden (HTTPS erforderlich).
                  </div>
                )}
                <form onSubmit={submitSave}>
                  <label className="field">
                    <span>Name</span>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      maxLength={60}
                      disabled={nameLocked || readOnly}
                      aria-disabled={nameLocked || readOnly}
                    />
                  </label>
                  {nameLocked && !readOnly && (
                    <p className="hint">Der Name ist nach Start der Ziehung gesperrt.</p>
                  )}
                  <label className="field">
                    <span>Wunschliste &amp; Hinweise (nur im Browser verschlüsselt)</span>
                    <textarea
                      className="note-input"
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      rows={4}
                      maxLength={2000}
                      disabled={readOnly}
                      placeholder={'z. B. „Schokolade, kein Schokokeksen", Größe, No-Go …'}
                    />
                  </label>
                  {!webCrypto && (
                    <p className="hint">Notizen können nur über HTTPS verschlüsselt werden.</p>
                  )}
                  {!readOnly && (
                    <div className="btn-row">
                      <button className="btn primary" type="submit" disabled={saving}>
                        {saving ? 'Wird gespeichert …' : saved ? '✓ Gespeichert' : 'Speichern'}
                      </button>
                    </div>
                  )}
                  {saveError && (
                    <div className="alert error" role="alert">
                      {saveError}
                    </div>
                  )}
                </form>

                {party.started && (
                  <div className="reveal-box">
                    <p className="reveal-label">Dein Wichtel</p>
                    {recipient ? (
                      <>
                        <p className="reveal-name">🎁 {recipient.name}</p>
                        {wichtelNote !== null && (
                          <p className="hint">
                            {wichtelNote !== '' ? `Hinweise: ${wichtelNote}` : 'Keine Hinweise hinterlassen.'}
                          </p>
                        )}
                        {wichtelNote === null && recipient.noteToken && (
                          <p className="hint">Hinweise können hier nicht entschlüsselt werden (HTTPS).</p>
                        )}
                      </>
                    ) : (
                      <p className="hint">Deine Zuteilung wird noch angezeigt …</p>
                    )}
                  </div>
                )}

                <div className="party-section">
                  <PartyLinkBox
                    label="Dein persönlicher Link"
                    url={toFullUrl(personalHash(partyId, partyKey, me.pid, me.token))}
                    hint="Speichere diesen Link – so kommst du jederzeit zurück und siehst deine Angaben sowie deinen Wichtel."
                  />
                </div>
              </div>
            ) : (
              <div className="party-join">
                <h3>Teilnehmen</h3>
                <p className="hint">
                  Kein Login nötig – gib einfach deinen Namen ein. Wer mag, hinterlässt verschlüsselte
                  Hinweise zu Geschenken und Vorlieben.
                </p>
                <form onSubmit={submitJoin}>
                  <label className="field">
                    <span>Dein Name</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={60}
                      required
                      autoFocus
                      placeholder={'z. B. Anna'}
                    />
                  </label>
                  <label className="field">
                    <span>Wunschliste &amp; Hinweise (optional, verschlüsselt)</span>
                    <textarea
                      className="note-input"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      rows={4}
                      maxLength={2000}
                      disabled={!webCrypto}
                      placeholder={'z. B. „Schokolade, kein Schokokeksen", Größe …'}
                    />
                  </label>
                  {!webCrypto && (
                    <p className="hint">
                      Notizen werden verschlüsselt und brauchen HTTPS – diese App läuft aktuell über HTTP.
                      Du kannst trotzdem ohne Notiz teilnehmen.
                    </p>
                  )}
                  <div className="btn-row">
                    <button className="btn primary" type="submit" disabled={joining}>
                      {joining ? 'Wird gespeichert …' : '🎉 Mitmachen'}
                    </button>
                  </div>
                  {joinError && (
                    <div className="alert error" role="alert">
                      {joinError}
                    </div>
                  )}
                </form>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
