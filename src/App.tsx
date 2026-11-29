import { useEffect, useState } from 'react';
import ParticipantsView from './components/ParticipantsView';
import DrawView from './components/DrawView';
import RevealView from './components/RevealView';
import Snowfall from './components/Snowfall';
import PartyHome from './components/PartyHome';
import PartyAdmin from './components/PartyAdmin';
import PartyConfirm from './components/PartyConfirm';
import PartyReset from './components/PartyReset';
import PartyView from './components/PartyView';
import type { Assignment } from './lib/draw';
import { drawWichtel } from './lib/draw';
import { parsePartyHash } from './lib/partyLinks';
import type { Participant } from './lib/storage';
import {
  clearAssignment,
  loadAssignment,
  loadParticipants,
  saveAssignment,
  saveParticipants,
} from './lib/storage';

/** Kleiner Hash-Router: #/view/<token> zeigt die verschlüsselte Zuteilung. */
function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return hash;
}

export default function App() {
  const hash = useHash();
  const revealMatch = hash.match(/^#\/view\/(.+)$/);
  if (revealMatch) {
    return <RevealView token={decodeURIComponent(revealMatch[1] ?? '')} />;
  }
  const partyRoute = parsePartyHash(hash);
  if (partyRoute !== null) {
    switch (partyRoute.kind) {
      case 'invite':
        return <PartyView partyId={partyRoute.partyId} partyKey={partyRoute.key} />;
      case 'personal':
        return (
          <PartyView
            partyId={partyRoute.partyId}
            partyKey={partyRoute.key}
            pid={partyRoute.pid}
            token={partyRoute.token}
          />
        );
      case 'admin':
        // Hinweis: „key" ist in React reserviert und käme nie an – deshalb „partyKey".
        return <PartyAdmin partyId={partyRoute.partyId} partyKey={partyRoute.key} />;
      case 'reset':
        return <PartyReset token={partyRoute.token} />;
      case 'confirm':
        return <PartyConfirm token={partyRoute.token} />;
    }
  }
  // #/party (ohne gültige ID) springt direkt auf den Party-Tab.
  const initialTab: Tab = hash.startsWith('#/party') ? 'party' : 'teilnehmer';
  return <MainApp initialTab={initialTab} />;
}

type Tab = 'teilnehmer' | 'auslosung' | 'party';

function MainApp({ initialTab }: { initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [participants, setParticipants] = useState<Participant[]>(() => loadParticipants());
  const [assignment, setAssignment] = useState<Assignment | null>(() => loadAssignment());

  useEffect(() => {
    saveParticipants(participants);
  }, [participants]);

  useEffect(() => {
    if (assignment) saveAssignment(assignment);
    else clearAssignment();
  }, [assignment]);

  const handleRedraw = () => {
    // Wirft DrawError mit verständlicher Meldung bei unmöglicher Auslosung.
    setAssignment(drawWichtel(participants.map((p) => p.id)));
  };

  return (
    <div className="app">
      <Snowfall />
      <header className="header">
        <h1>🎄 Wichtel-Auslosung</h1>
        <p className="subtitle">Lokal im Browser – kein Server, keine Datenbank.</p>
      </header>

      <nav className="tabs" role="tablist" aria-label="Hauptmenü">
        <button
          role="tab"
          aria-selected={tab === 'teilnehmer'}
          className={tab === 'teilnehmer' ? 'active' : ''}
          onClick={() => setTab('teilnehmer')}
        >
          👥 Teilnehmer
        </button>
        <button
          role="tab"
          aria-selected={tab === 'auslosung'}
          className={tab === 'auslosung' ? 'active' : ''}
          onClick={() => setTab('auslosung')}
        >
          🎲 Auslosung
        </button>
        <button
          role="tab"
          aria-selected={tab === 'party'}
          className={tab === 'party' ? 'active' : ''}
          onClick={() => setTab('party')}
        >
          🎉 Party
        </button>
      </nav>

      <main className="content">
        {tab === 'teilnehmer' ? (
          <ParticipantsView participants={participants} onChange={setParticipants} />
        ) : tab === 'auslosung' ? (
          <DrawView
            participants={participants}
            assignment={assignment}
            onRedraw={handleRedraw}
            onClear={() => setAssignment(null)}
          />
        ) : (
          <PartyHome />
        )}
      </main>

      <footer className="footer">
        <p>
          Abwesende erhalten einen persönlichen, verschlüsselten Link (AES-GCM) – der
          Schlüssel bleibt im URL-Fragment und wird nie an einen Server gesendet.
        </p>
      </footer>
    </div>
  );
}
