import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractPartyLink,
  inviteHash,
  personalHash,
  adminHash,
  resetHash,
  confirmHash,
  toFullUrl,
  parsePartyHash,
} from '../partyLinks';

const partyId = '123e4567-e89b-42d3-a456-426614174000';
const key = 'a'.repeat(64);
const pid = '223e4567-e89b-42d3-a456-426614174001';
const token = 'b'.repeat(64);

afterEach(() => {
  vi.unstubAllGlobals();
});

/* -------------------------------- Hash-Bau -------------------------------- */

describe('Hash-Bausteine', () => {
  it('inviteHash baut #/party/<id>/<key>', () => {
    expect(inviteHash(partyId, key)).toBe(`#/party/${partyId}/${key}`);
  });

  it('personalHash baut #/party/<id>/<key>/<pid>/<token>', () => {
    expect(personalHash(partyId, key, pid, token)).toBe(`#/party/${partyId}/${key}/${pid}/${token}`);
  });

  it('adminHash baut #/admin/<id> (mit optionalem Key)', () => {
    expect(adminHash(partyId)).toBe(`#/admin/${partyId}`);
    expect(adminHash(partyId, key)).toBe(`#/admin/${partyId}/${key}`);
  });

  it('resetHash baut #/reset/<token>', () => {
    expect(resetHash(token)).toBe(`#/reset/${token}`);
  });

  it('confirmHash baut #/confirm/<token>', () => {
    expect(confirmHash(token)).toBe(`#/confirm/${token}`);
  });

  it('toFullUrl verbindet Basis-URL und Hash', () => {
    expect(toFullUrl(`#/party/${partyId}/${key}`, 'https://wichteln.th3seb.com/wichteln/')).toBe(
      `https://wichteln.th3seb.com/wichteln/#/party/${partyId}/${key}`,
    );
  });
});

/* --------------------------------- Parsing -------------------------------- */

describe('parsePartyHash', () => {
  it('erkennt einen Einladungs-Hash', () => {
    expect(parsePartyHash(inviteHash(partyId, key))).toEqual({
      kind: 'invite',
      partyId,
      key,
    });
  });

  it('erkennt einen persönlichen Hash', () => {
    expect(parsePartyHash(personalHash(partyId, key, pid, token))).toEqual({
      kind: 'personal',
      partyId,
      key,
      pid,
      token,
    });
  });

  it('erkennt einen Admin-Hash ohne Key', () => {
    expect(parsePartyHash(adminHash(partyId))).toEqual({ kind: 'admin', partyId });
  });

  it('erkennt einen Admin-Hash mit Key', () => {
    expect(parsePartyHash(adminHash(partyId, key))).toEqual({
      kind: 'admin',
      partyId,
      key,
    });
  });

  it('erkennt einen Reset-Hash', () => {
    expect(parsePartyHash(resetHash(token))).toEqual({ kind: 'reset', token });
  });

  it('erkennt einen Bestätigungs-Hash', () => {
    expect(parsePartyHash(confirmHash(token))).toEqual({ kind: 'confirm', token });
  });

  it('erkennt Party-Ids auch in Großbuchstaben (UUID_RE ist case-insensitiv)', () => {
    const upper = partyId.toUpperCase();
    expect(parsePartyHash(`#/party/${upper}/${key}`)).toEqual({
      kind: 'invite',
      partyId: upper,
      key,
    });
  });

  it('lehnt Party-Keys mit falscher Länge ab', () => {
    expect(parsePartyHash(`#/party/${partyId}/${'a'.repeat(32)}`)).toBeNull();
    expect(parsePartyHash(`#/party/${partyId}/${'a'.repeat(63)}`)).toBeNull();
    expect(parsePartyHash(`#/party/${partyId}/${'a'.repeat(65)}`)).toBeNull();
  });

  it('lehnt Party-Keys mit Großbuchstaben ab', () => {
    expect(parsePartyHash(`#/party/${partyId}/${'A'.repeat(64)}`)).toBeNull();
  });

  it('lehnt ungültige Party-Ids ab', () => {
    expect(parsePartyHash(`#/party/${partyId.slice(0, 10)}/${key}`)).toBeNull();
    expect(parsePartyHash(`#/party/${'1'.repeat(36)}/${key}`)).toBeNull();
  });

  it('lehnt einen persönlichen Hash mit ungültiger pid ab', () => {
    expect(parsePartyHash(`#/party/${partyId}/${key}/nicht-uuid/${token}`)).toBeNull();
  });

  it('lehnt einen persönlichen Hash mit ungültigem Token ab', () => {
    expect(parsePartyHash(`#/party/${partyId}/${key}/${pid}/${'b'.repeat(32)}`)).toBeNull();
  });

  it('lehnt einen Reset-Hash mit Großbuchstaben ab', () => {
    expect(parsePartyHash(`#/reset/${token.toUpperCase()}`)).toBeNull();
    expect(parsePartyHash(`#/reset/${'f'.repeat(63)}`)).toBeNull();
  });

  it('lehnt einen Bestätigungs-Hash mit Großbuchstaben oder falscher Länge ab', () => {
    expect(parsePartyHash(`#/confirm/${token.toUpperCase()}`)).toBeNull();
    expect(parsePartyHash(`#/confirm/${'f'.repeat(63)}`)).toBeNull();
    expect(parsePartyHash(`#/confirm/${'f'.repeat(65)}`)).toBeNull();
  });

  it('kehrt für nicht-Party-Hashes null zurück', () => {
    expect(parsePartyHash('')).toBeNull();
    expect(parsePartyHash('#')).toBeNull();
    expect(parsePartyHash('#/')).toBeNull();
    expect(parsePartyHash('#/view/some-local-token')).toBeNull();
    expect(parsePartyHash('#/party')).toBeNull();
    expect(parsePartyHash(`#/party/${partyId}`)).toBeNull();
    expect(parsePartyHash('#/admin')).toBeNull();
    expect(parsePartyHash(`#/admin/${partyId.slice(0, 10)}`)).toBeNull();
    expect(parsePartyHash(`#/admin/${partyId}/${'A'.repeat(64)}`)).toBeNull();
    expect(parsePartyHash('#/reset/kurz')).toBeNull();
  });
});

/* ------------------------------- Link-Extraktion --------------------------- */

describe('extractPartyLink', () => {
  it('extrahiert die Route aus einer vollständigen URL', () => {
    const url = `https://wichteln.th3seb.com/wichteln/#/party/${partyId}/${key}`;
    expect(extractPartyLink(url)).toEqual({ kind: 'invite', partyId, key });
  });

  it('extrahiert die Route aus einem Text mit umgebendem Text', () => {
    const text = `Komm zu meiner Wichtelparty! ${toFullUrl(inviteHash(partyId, key), 'https://th3seb.github.io/wichteln/')} 🎁`;
    expect(extractPartyLink(text)).toEqual({ kind: 'invite', partyId, key });
  });

  it('extrahiert auch persönliche Links', () => {
    const url = `https://wichteln.th3seb.com/wichteln/#/party/${partyId}/${key}/${pid}/${token}`;
    expect(extractPartyLink(url)).toEqual({ kind: 'personal', partyId, key, pid, token });
  });

  it('extrahiert Admin- und Reset-Links', () => {
    expect(extractPartyLink(`https://wichteln.th3seb.com/wichteln/${adminHash(partyId)}`)).toEqual({
      kind: 'admin',
      partyId,
    });
    expect(extractPartyLink(`https://wichteln.th3seb.com/wichteln/${resetHash(token)}`)).toEqual({
      kind: 'reset',
      token,
    });
  });

  it('kehrt ohne # null zurück', () => {
    expect(extractPartyLink('https://wichteln.th3seb.com/wichteln/')).toBeNull();
    expect(extractPartyLink('kein link hier')).toBeNull();
    expect(extractPartyLink('')).toBeNull();
  });

  it('kehrt bei ungültigen Fragmenten null zurück', () => {
    expect(extractPartyLink(`https://x.example/#/party/${partyId}/${'a'.repeat(32)}`)).toBeNull();
    expect(extractPartyLink(`https://x.example/#/view/local-token`)).toBeNull();
  });
});

/* ------------------------------ toFullUrl/Window --------------------------- */

describe('toFullUrl ohne explizite Basis', () => {
  it('nutzt window.location.origin + pathname als Basis', () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.test', pathname: '/wichteln/' } });
    expect(toFullUrl('#/party/x')).toBe('https://example.test/wichteln/#/party/x');
  });

  it('fällt ohne window auf einen leeren Basis-String zurück (Node)', () => {
    // In der Node-Testumgebung ist window nicht definiert.
    expect(toFullUrl('#/party/x')).toBe('#/party/x');
  });
});
