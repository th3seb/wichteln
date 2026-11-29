/**
 * Die API-Endpunkte der Wichtel-Party.
 *
 * Übersicht (siehe auch README):
 *  - POST   /api/accounts                       → Konto anlegen
 *  - POST   /api/auth/login                     → Login → Session-Token
 *  - POST   /api/auth/logout                    → Session beenden
 *  - POST   /api/auth/reset-request             → Reset-Mail anfordern
 *  - POST   /api/auth/reset                     → Passwort mit Token setzen
 *  - POST   /api/auth/confirm                   → E-Mail mit Bestätigungs-Token verifizieren
 *  - POST   /api/parties                        → Party anlegen (Session nötig)
 *  - GET    /api/parties/:id                    → Party (öffentlich, ohne Geheimnisse)
 *  - POST   /api/parties/:id/join               → teilnehmen (idempotent)
 *  - PUT    /api/parties/:id/participants/:pid  → eigenen Eintrag ändern
 *  - PATCH  /api/parties/:id                    → Einstellungen ändern (Owner)
 *  - POST   /api/parties/:id/admin/start        → Ziehung starten (Owner)
 *  - DELETE /api/parties/:id                    → Party löschen (Owner)
 */

import { hashPassword, randomToken, uuidV4, verifyPassword } from './crypto.js';
import { APP_BASE, confirmationEmailHtml, resetEmailHtml } from './email.js';
import {
  clientIp,
  extractBearerToken,
  getNumber,
  getString,
  HttpError,
  jsonOk,
  readJson,
} from './http.js';
import { checkRateLimit } from './rateLimit.js';
import { deleteParty, readParty, readPartyOrGone, updateParty, writeParty } from './store.js';
import {
  DAY_MS,
  EMAIL_RE,
  GRACE_MS,
  MAX_PARTICIPANTS,
  RESET_TOKEN_TTL_MS,
  TOKEN_RE,
  USERNAME_RE,
  UUID_RE,
  type Env,
  type Party,
  type Participant,
} from './types.js';
import {
  createSession,
  deleteSession,
  findAccountByConfirmToken,
  findAccountByResetToken,
  findUserByUsername,
  getSession,
  issueConfirmToken,
  issueResetToken,
  readUser,
  registerUser,
  revokeConfirmToken,
  revokeResetToken,
  updateUser,
} from './users.js';
import { validateAssignment } from './validate.js';

export interface HandlerCtx {
  env: Env;
  now: () => number;
  /** E-Mail-Versand (Resend) oder `null`, wenn kein API-Key konfiguriert ist. */
  mailer: ((to: string, subject: string, html: string) => Promise<void>) | null;
  rateLimit: {
    apiPerMin: number;
    loginLimit: number;
    loginWindowMs: number;
    resetRequestLimit: number;
    resetRequestWindowMs: number;
  };
}

/**
 * Party für Antworten aufbereiten.
 *
 * WICHTIG: Die persönlichen Teilnehmer-Tokens werden NIE zurückgegeben –
 * sie sind die Zugangsdaten zum Ändern des eigenen Eintrags und erscheinen
 * daher nur in den Join-/Update-Antworten an den jeweiligen Teilnehmer.
 * `ownerId` wird bewusst mitgeliefert, damit die Admin-Oberfläche prüfen
 * kann, ob das eingeloggte Konto der Besitzer ist (bloße UUID, kein Secret).
 *
 * Die Zuteilungstabelle (`assignment`) ist ein Geheimnis: Sie wird NUR
 * mitgeliefert, wenn `revealAssignment` gesetzt ist – das darf nur der
 * Party-Besitzer (per gültigem Session-Token nachgewiesen) sein. Alle
 * anderen Aufrufer (Teilnehmer, anonyme GETs) erhalten `assignment: null`,
 * damit die Tabelle nicht im Netzwerkprotokoll sichtbar ist.
 */
function publicParty(party: Party, now: number, revealAssignment: boolean): Record<string, unknown> {
  return {
    id: party.id,
    title: party.title,
    ownerId: party.ownerId,
    createdAt: party.createdAt,
    expiresAt: party.expiresAt,
    expired: now > party.expiresAt,
    version: party.version,
    started: party.started,
    startedAt: party.startedAt,
    assignment: revealAssignment ? party.assignment : null,
    participants: party.participants.map(({ token: _token, ...rest }) => rest),
  };
}

/** Liest und validiert die Session aus dem Authorization-Header. */
async function requireSession(ctx: HandlerCtx, request: Request): Promise<{ accountId: string }> {
  const token = extractBearerToken(request);
  if (!token) throw new HttpError(401, 'Anmeldung erforderlich.');
  const session = await getSession(ctx.env, token);
  if (!session) throw new HttpError(401, 'Sitzung ungültig oder abgelaufen – bitte erneut anmelden.');
  return session;
}

/**
 * Prüft, dass die Party existiert und die Session auf den Besitzer zeigt.
 * Liefert die Party, damit der Handler sie nicht erneut laden muss.
 */
async function requireOwner(
  ctx: HandlerCtx,
  id: string,
  request: Request,
): Promise<Party> {
  const session = await requireSession(ctx, request);
  const party = await readParty(ctx.env, id);
  if (!party) throw new HttpError(404, 'Party nicht gefunden.');
  if (party.ownerId !== session.accountId) {
    throw new HttpError(403, 'Nur der Besitzer kann diese Aktion ausführen.');
  }
  return party;
}

/** NoteToken normalisieren: leer/fehlend → undefined (keine Notiz). */
function normalizeNote(raw: string | undefined): string | undefined {
  return raw !== undefined && raw !== '' ? raw : undefined;
}

/** Normalisiert einen Benutzernamen (trim + Kleinschreibung). */
function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/* ------------------------------- register -------------------------------- */

export async function handleRegister(request: Request, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const rawUsername = getString(body, 'username', { min: 1, max: 32 });
  if (rawUsername === undefined) throw new HttpError(400, 'Fehlendes Feld „username".');
  const username = normalizeUsername(rawUsername);
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(
      400,
      'Ungültiger Benutzername (3–32 Zeichen, beginnt mit Buchstabe/Ziffer, erlaubt: a–z, 0–9, Punkt, Unterstrich, Bindestrich).',
    );
  }
  const password = getString(body, 'password', { min: 8, max: 128 });
  if (password === undefined) throw new HttpError(400, 'Fehlendes Feld „password" (min. 8 Zeichen).');
  const rawEmail = getString(body, 'email', { max: 254, allowEmpty: true });
  let email: string | undefined;
  if (rawEmail !== undefined && rawEmail !== '') {
    const candidate = rawEmail.trim();
    if (!EMAIL_RE.test(candidate)) throw new HttpError(400, 'Ungültige E-Mail-Adresse.');
    email = candidate;
  }

  const t = ctx.now();
  const passwordHash = await hashPassword(password);
  const result = await registerUser(ctx.env, username, passwordHash, email, t);
  if (!result.ok) throw new HttpError(409, 'Dieser Benutzername ist bereits vergeben.');

  // E-Mail-Bestätigung: Bestätigungs-Link an die neue Adresse senden.
  // Best-effort: ohne konfigurierten Mailer wird registriert, aber keine
  // Mail verschickt (damit lokale Dev/Umfelde ohne RESEND_API_KEY laufen).
  if (email !== undefined && ctx.mailer !== null) {
    const confirmToken = randomToken();
    await issueConfirmToken(ctx.env, result.account.id, confirmToken);
    const confirmUrl = `${APP_BASE}/#/confirm/${confirmToken}`;
    try {
      await ctx.mailer(email, 'Wichtel: Bestätige deine E-Mail', confirmationEmailHtml(confirmUrl));
    } catch {
      throw new HttpError(500, 'E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.');
    }
  }
  return jsonOk({ id: result.account.id, username: result.account.username }, 201);
}

/* --------------------------------- login --------------------------------- */

export async function handleLogin(request: Request, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const rawUsername = getString(body, 'username', { min: 1, max: 32 });
  if (rawUsername === undefined) throw new HttpError(400, 'Fehlendes Feld „username".');
  const username = normalizeUsername(rawUsername);
  const password = getString(body, 'password', { min: 1, max: 128 });
  if (password === undefined) throw new HttpError(400, 'Fehlendes Feld „password".');
  const t = ctx.now();

  // Brute-Force-Schutz: Limit pro Konto (inkl. unbekannter Benutzernamen).
  const rl = await checkRateLimit(
    ctx.env.PARTY_KV,
    `login:${username}`,
    ctx.rateLimit.loginLimit,
    ctx.rateLimit.loginWindowMs,
    t,
  );
  if (!rl.allowed) {
    throw new HttpError(429, 'Zu viele Login-Versuche. Bitte später erneut versuchen.', {
      retryAfterSeconds: Math.ceil(rl.retryAfterMs / 1000),
    });
  }

  const user = await findUserByUsername(ctx.env, username);
  if (user === null || !(await verifyPassword(password, user.passwordHash))) {
    throw new HttpError(401, 'Benutzername oder Passwort ist falsch.');
  }
  const session = await createSession(ctx.env, user.id, t);
  return jsonOk({
    token: session.token,
    expiresAt: session.expiresAt,
    username: user.username,
    /** Konto-ID (bloße UUID, kein Secret) – benötigt die Admin-Oberfläche,
     * um die Besitzerschaft (party.ownerId) lokal prüfen zu können. */
    accountId: user.id,
    /** `true`, wenn keine E-Mail hinterlegt ist oder sie bereits bestätigt wurde. */
    emailConfirmed: user.email === undefined ? true : user.emailConfirmed === true,
  });
}

/* --------------------------------- logout -------------------------------- */

export async function handleLogout(request: Request, ctx: HandlerCtx): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) throw new HttpError(401, 'Fehlender Session-Token.');
  await deleteSession(ctx.env, token);
  return jsonOk({ ok: true });
}

/* ----------------------------- reset-request ----------------------------- */

export async function handleResetRequest(request: Request, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const rawUsername = getString(body, 'username', { min: 1, max: 32 });
  if (rawUsername === undefined) throw new HttpError(400, 'Fehlendes Feld „username".');
  const username = normalizeUsername(rawUsername);
  const t = ctx.now();
  const ip = clientIp(request);

  if (ctx.mailer === null) {
    throw new HttpError(503, 'E-Mail-Versand ist auf diesem Server nicht konfiguriert.');
  }

  // Brute-Force-/Spam-Schutz: Limit pro IP + Benutzername.
  const rl = await checkRateLimit(
    ctx.env.PARTY_KV,
    `resetreq:${username}:${ip}`,
    ctx.rateLimit.resetRequestLimit,
    ctx.rateLimit.resetRequestWindowMs,
    t,
  );
  if (!rl.allowed) {
    throw new HttpError(429, 'Zu viele Reset-Anfragen. Bitte später erneut versuchen.', {
      retryAfterSeconds: Math.ceil(rl.retryAfterMs / 1000),
    });
  }

  const user = await findUserByUsername(ctx.env, username);
  if (user?.email) {
    const token = randomToken();
    const expiresAt = t + RESET_TOKEN_TTL_MS;
    const updated = await updateUser(ctx.env, user.id, (account) => {
      account.resetToken = { token, expiresAt };
      return account;
    });
    if (!updated.ok) throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
    await issueResetToken(ctx.env, user.id, token);
    const resetUrl = `${APP_BASE}/#/reset/${token}`;
    try {
      await ctx.mailer(user.email, 'Wichtel: Passwort-Reset', resetEmailHtml(resetUrl));
    } catch {
      throw new HttpError(500, 'E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.');
    }
  }
  // Immer „gesendet" antworten, damit sich keine Konten/E-Mails abfragen lassen.
  return jsonOk({ sent: true });
}

/* ---------------------------------- reset -------------------------------- */

export async function handleReset(request: Request, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const token = getString(body, 'token', { min: 16, max: 128 });
  if (token === undefined) throw new HttpError(400, 'Fehlendes Feld „token".');
  const newPassword = getString(body, 'password', { min: 8, max: 128 });
  if (newPassword === undefined) {
    throw new HttpError(400, 'Fehlendes Feld „password" (min. 8 Zeichen).');
  }
  const t = ctx.now();

  const accountId = await findAccountByResetToken(ctx.env, token);
  if (!accountId) throw new HttpError(400, 'Reset-Token ungültig oder abgelaufen.');
  const user = await readUser(ctx.env, accountId);
  if (
    !user ||
    user.resetToken?.token !== token ||
    (user.resetToken?.expiresAt ?? 0) <= t
  ) {
    await revokeResetToken(ctx.env, token);
    throw new HttpError(400, 'Reset-Token ungültig oder abgelaufen.');
  }

  const passwordHash = await hashPassword(newPassword);
  const result = await updateUser(ctx.env, accountId, (account) => {
    account.passwordHash = passwordHash;
    account.resetToken = undefined;
    return account;
  });
  if (!result.ok) throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
  await revokeResetToken(ctx.env, token);
  return jsonOk({ ok: true });
}

/* --------------------------------- confirm -------------------------------- */

export async function handleConfirm(request: Request, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const token = getString(body, 'token', { min: 16, max: 128 });
  if (token === undefined) throw new HttpError(400, 'Fehlendes Feld „token".');

  // Der Token lebt nur im KV (TTL 30 Min) – abgelaufene Links fallen durch.
  const accountId = await findAccountByConfirmToken(ctx.env, token);
  if (!accountId) throw new HttpError(400, 'Bestätigungs-Link ungültig oder abgelaufen.');
  const user = await readUser(ctx.env, accountId);
  if (!user) throw new HttpError(400, 'Bestätigungs-Link ungültig oder abgelaufen.');

  const result = await updateUser(ctx.env, accountId, (account) => {
    account.emailConfirmed = true;
    return account;
  });
  if (!result.ok) throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
  await revokeConfirmToken(ctx.env, token);
  return jsonOk({ ok: true });
}

/* ------------------------------ createParty ------------------------------ */

export async function handleCreateParty(request: Request, ctx: HandlerCtx): Promise<Response> {
  const session = await requireSession(ctx, request);
  const body = await readJson(request);
  const expiresDays = getNumber(body, 'expiresDays', { min: 1, max: 365, integer: true }) ?? 30;
  const title = getString(body, 'title', { max: 80, allowEmpty: true }) ?? '';
  const t = ctx.now();

  const party: Party = {
    id: uuidV4(),
    title,
    ownerId: session.accountId,
    createdAt: t,
    expiresAt: t + expiresDays * DAY_MS,
    version: 1,
    participants: [],
    assignment: null,
    started: false,
    startedAt: null,
  };

  await writeParty(ctx.env, party, t);
  return jsonOk(
    { id: party.id, title: party.title, createdAt: party.createdAt, expiresAt: party.expiresAt },
    201,
  );
}

/* -------------------------------- getParty ------------------------------- */

export async function handleGetParty(request: Request, id: string, ctx: HandlerCtx): Promise<Response> {
  const t = ctx.now();
  const result = await readPartyOrGone(ctx.env, id, t);
  if (!result) throw new HttpError(404, 'Party nicht gefunden.');
  if (result.gone) throw new HttpError(410, 'Party ist abgelaufen und wurde entfernt.');

  // Die Zuteilungstabelle wird nur dem Besitzer offenbart: Ein gültiger
  // Session-Token im Authorization-Header muss auf party.ownerId zeigen.
  // Anonyme Aufrufe und fremde Sessions erhalten `assignment: null` –
  // Teilnehmer erfahren ihren Wichtel ausschließlich über den persönlich
  // berechneten Reveal-Link (client-seitiger Hash, kein Server-Datenzugriff).
  let revealAssignment = false;
  const bearer = extractBearerToken(request);
  if (bearer !== null) {
    const session = await getSession(ctx.env, bearer);
    revealAssignment = session !== null && session.accountId === result.party.ownerId;
  }
  const body = publicParty(result.party, t, revealAssignment);

  // Optional: ?participantToken=<64 hex> → der vollständige Eintrag des
  // fraglichen Teilnehmers (inkl. Token + NoteToken), damit die persönliche
  // Ansicht "mich" identifizieren, die eigene Notiz entschlüsseln und nach
  // dem Start die Infos des eigenen Wichtels einordnen kann. Alle anderen
  // Teilnehmer bleiben in `participants` token-streifig, wie immer.
  // Unbekannter (aber formgültiger) Token → `me` wird einfach weggelassen,
  // die öffentliche Party wird trotzdem geliefert.
  const rawToken = new URL(request.url).searchParams.get('participantToken');
  if (rawToken !== null) {
    if (!TOKEN_RE.test(rawToken)) {
      throw new HttpError(400, 'Ungültiges Format für „participantToken".');
    }
    const me = result.party.participants.find((p) => p.token === rawToken);
    if (me !== undefined) {
      body.me = me;
      // Der Teilnehmer erfährt ausschließlich seinen EIGENEN Eintrag
      // (wem er schenkt) – die volle Tabelle geht nie an Teilnehmer:innen.
      body.myRecipientPid = result.party.started
        ? (result.party.assignment?.[me.pid] ?? null)
        : null;
    }
  }

  return jsonOk(body);
}

/* ------------------------------- joinParty ------------------------------- */

function joinError(error: string): never {
  switch (error) {
    case 'not-found':
      throw new HttpError(404, 'Party nicht gefunden.');
    case 'expired':
      throw new HttpError(403, 'Party ist abgelaufen – keine Teilnahme mehr möglich.');
    case 'started':
      throw new HttpError(403, 'Die Ziehung hat bereits begonnen – keine neuen Teilnehmer mehr.');
    case 'full':
      throw new HttpError(403, 'Diese Party ist voll.');
    default:
      throw new HttpError(409, 'Konflikt bei der Aktualisierung. Bitte erneut versuchen.');
  }
}

export async function handleJoinParty(request: Request, id: string, ctx: HandlerCtx): Promise<Response> {
  const body = await readJson(request);
  const name = getString(body, 'name', { min: 1, max: 60 });
  if (name === undefined) throw new HttpError(400, 'Fehlendes Feld „name".');
  const noteToken = normalizeNote(getString(body, 'noteToken', { max: 8192, allowEmpty: true }));
  const pidParam = getString(body, 'pid', { max: 64 });
  if (pidParam !== undefined && !UUID_RE.test(pidParam)) {
    throw new HttpError(400, 'Ungültige Teilnehmer-ID „pid".');
  }
  const t = ctx.now();
  // Stabiler pid über eventuelle Wiederholungen (Idempotenz der Teilnahme).
  const participantPid = pidParam ?? uuidV4();

  const result = await updateParty(ctx.env, id, (party) => {
    if (t > party.expiresAt) return 'expired';
    if (party.started) return 'started';
    if (party.participants.length >= MAX_PARTICIPANTS) return 'full';

    const existing = party.participants.find((p) => p.pid === participantPid);
    if (existing) {
      const updated: Participant = {
        ...existing,
        name,
        noteToken: noteToken !== undefined ? noteToken : existing.noteToken,
        updatedAt: t,
      };
      party.participants = party.participants.map((p) => (p.pid === participantPid ? updated : p));
    } else {
      party.participants = [
        ...party.participants,
        {
          pid: participantPid,
          name,
          noteToken,
          token: randomToken(),
          joinedAt: t,
          updatedAt: t,
        },
      ];
    }
    return party;
  }, t);

  if (!result.ok) joinError(result.error);
  const participant = result.party.participants.find((p) => p.pid === participantPid);
  return jsonOk({ participant });
}

/* ---------------------------- updateParticipant -------------------------- */

function updateParticipantError(error: string): never {
  switch (error) {
    case 'not-found':
      throw new HttpError(404, 'Party nicht gefunden.');
    case 'gone':
      throw new HttpError(410, 'Party ist abgelaufen und wurde entfernt.');
    case 'expired':
      throw new HttpError(403, 'Party ist abgelaufen – nur noch lesend.');
    case 'not-found-participant':
      throw new HttpError(404, 'Teilnehmer nicht gefunden.');
    case 'forbidden':
      throw new HttpError(403, 'Ungültiger Teilnehmer-Token.');
    case 'name-locked':
      throw new HttpError(403, 'Nach Beginn der Ziehung ist der Name nicht mehr änderbar.');
    default:
      throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
  }
}

export async function handleUpdateParticipant(
  request: Request,
  id: string,
  pid: string,
  ctx: HandlerCtx,
): Promise<Response> {
  const body = await readJson(request);
  const token = getString(body, 'token', { min: 8, max: 128 });
  if (token === undefined) throw new HttpError(400, 'Fehlendes Feld „token".');
  const name = getString(body, 'name', { min: 1, max: 60 });
  const noteRaw = getString(body, 'noteToken', { max: 8192, allowEmpty: true });
  const noteToken = normalizeNote(noteRaw);
  const t = ctx.now();

  const result = await updateParty(ctx.env, id, (party) => {
    if (t > party.expiresAt + GRACE_MS) return 'gone';
    if (t > party.expiresAt) return 'expired';
    const idx = party.participants.findIndex((p) => p.pid === pid);
    if (idx === -1) return 'not-found-participant';
    const me = party.participants[idx];
    if (me.token !== token) return 'forbidden';
    if (name !== undefined && party.started) return 'name-locked';

    const updated: Participant = {
      ...me,
      name: name !== undefined ? name : me.name,
      noteToken: noteRaw !== undefined ? noteToken : me.noteToken,
      updatedAt: t,
    };
    const participants = party.participants.slice();
    participants[idx] = updated;
    party.participants = participants;
    return party;
  }, t);

  if (!result.ok) updateParticipantError(result.error);
  const participant = result.party.participants.find((p) => p.pid === pid);
  return jsonOk({ participant });
}

/* --------------------------------- adminPatch ---------------------------- */

function conflictOrNotFound(error: string): never {
  if (error === 'not-found') throw new HttpError(404, 'Party nicht gefunden.');
  throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
}

export async function handleAdminPatch(request: Request, id: string, ctx: HandlerCtx): Promise<Response> {
  await requireOwner(ctx, id, request);
  const body = await readJson(request);
  const title = getString(body, 'title', { max: 80, allowEmpty: true });
  const expiresDays = getNumber(body, 'expiresDays', { min: 1, max: 365, integer: true });
  const t = ctx.now();

  const result = await updateParty(ctx.env, id, (party) => {
    if (title !== undefined) party.title = title;
    if (expiresDays !== undefined) party.expiresAt = t + expiresDays * DAY_MS;
    return party;
  }, t);
  if (!result.ok) conflictOrNotFound(result.error);
  // requireOwner hat die Besitzerschaft bestätigt → Tabelle offenlegen.
  return jsonOk(publicParty(result.party, t, true));
}

/* --------------------------------- adminStart ---------------------------- */

export async function handleAdminStart(request: Request, id: string, ctx: HandlerCtx): Promise<Response> {
  await requireOwner(ctx, id, request);
  const body = await readJson(request);
  const assignmentRaw = body.assignment;
  if (
    assignmentRaw === null ||
    typeof assignmentRaw !== 'object' ||
    Array.isArray(assignmentRaw)
  ) {
    throw new HttpError(400, 'Fehlende oder ungültige „assignment".');
  }
  const assignment = assignmentRaw as Record<string, string>;
  const t = ctx.now();

  const result = await updateParty(ctx.env, id, (party) => {
    if (party.started) return 'already-started';
    if (t > party.expiresAt) return 'expired';
    const ids = party.participants.map((p) => p.pid);
    if (ids.length < 2) return 'too-few';
    const problems = validateAssignment(ids, assignment);
    if (problems.length > 0) return 'invalid-assignment';
    party.started = true;
    party.startedAt = t;
    party.assignment = assignment;
    return party;
  }, t);

  if (!result.ok) {
    switch (result.error) {
      case 'not-found':
        throw new HttpError(404, 'Party nicht gefunden.');
      case 'already-started':
        throw new HttpError(409, 'Die Ziehung hat bereits begonnen.');
      case 'expired':
        throw new HttpError(403, 'Party ist abgelaufen.');
      case 'too-few':
        throw new HttpError(400, 'Zu wenige Teilnehmer für die Ziehung.');
      case 'invalid-assignment':
        throw new HttpError(400, 'Ungültige Zuteilung.');
      default:
        throw new HttpError(409, 'Konflikt. Bitte erneut versuchen.');
    }
  }
  // requireOwner hat die Besitzerschaft bestätigt → Tabelle offenlegen.
  return jsonOk(publicParty(result.party, t, true));
}

/* --------------------------------- deleteParty --------------------------- */

export async function handleDeleteParty(request: Request, id: string, ctx: HandlerCtx): Promise<Response> {
  await requireOwner(ctx, id, request);
  await deleteParty(ctx.env, id);
  return jsonOk({ deleted: true });
}
