/**
 * Wichtel-Party-API – Cloudflare-Worker-Einstiegspunkt.
 *
 * Routing:
 *  - GET    /health                           → Liveness-Check (ohne Rate-Limit)
 *  - POST   /api/accounts                     → Konto anlegen
 *  - POST   /api/auth/login                   → Login → Session-Token
 *  - POST   /api/auth/logout                  → Session beenden
 *  - POST   /api/auth/reset-request           → Reset-Mail anfordern
 *  - POST   /api/auth/reset                   → Passwort mit Token setzen
 *  - POST   /api/auth/confirm                 → E-Mail mit Bestätigungs-Token verifizieren
 *  - POST   /api/parties                      → Party anlegen (Session nötig)
 *  - GET    /api/parties/:id                  → Party (öffentlich, ohne Geheimnisse)
 *  - POST   /api/parties/:id/join             → teilnehmen (idempotent)
 *  - PUT    /api/parties/:id/participants/:pid → eigenen Eintrag ändern
 *  - PATCH  /api/parties/:id                  → Einstellungen ändern (Owner)
 *  - POST   /api/parties/:id/admin/start      → Ziehung starten (Owner)
 *  - DELETE /api/parties/:id                  → Party löschen (Owner)
 *
 * Alle /api/*-Anfragen: Rate-Limit (Default 60/min/IP).
 * OPTIONS (CORS-Preflight) wird direkt mit 204 beantwortet.
 */

import {
  handleAdminPatch,
  handleAdminStart,
  handleConfirm,
  handleCreateParty,
  handleDeleteParty,
  handleGetParty,
  handleJoinParty,
  handleLogin,
  handleLogout,
  handleRegister,
  handleReset,
  handleResetRequest,
  handleUpdateParticipant,
  type HandlerCtx,
} from './handlers.js';
import { clientIp, corsHeaders, HttpError, jsonError, jsonOk, withCors } from './http.js';
import { checkRateLimit } from './rateLimit.js';
import { createResendMailer } from './email.js';
import {
  API_PER_MIN,
  API_WINDOW_MS,
  LOGIN_LIMIT,
  LOGIN_WINDOW_MS,
  RESET_REQUEST_LIMIT,
  RESET_REQUEST_WINDOW_MS,
  UUID_RE,
  type Env,
  type WorkerOptions,
} from './types.js';

function methodNotAllowed(allowed: readonly string[]): never {
  throw new HttpError(405, 'Methode nicht erlaubt.', { allowedMethods: allowed.join(', ') });
}

async function route(request: Request, ctx: HandlerCtx): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  const segments = url.pathname.split('/').filter((s) => s.length > 0);

  // Liveness-Check (ohne Rate-Limit, ohne Auth).
  if (segments.length === 1 && (segments[0] === 'health' || segments[0] === 'status')) {
    return jsonOk({ ok: true, service: 'wichteln-party-api' });
  }

  // Wurzel: kurze Verwendungshinweise.
  if (segments.length === 0) {
    return jsonOk({ service: 'wichteln-party-api', health: '/health' });
  }

  if (segments[0] !== 'api') {
    throw new HttpError(404, 'Unbekannter Pfad.');
  }

  const rest = segments.slice(1);

  /* ------------------------------- Konten/Auth ------------------------------- */

  // /api/accounts
  if (rest.length === 1 && rest[0] === 'accounts') {
    if (method !== 'POST') throw methodNotAllowed(['POST']);
    return handleRegister(request, ctx);
  }

  // /api/auth/login | logout | reset-request | reset
  if (rest.length === 2 && rest[0] === 'auth') {
    switch (rest[1]) {
      case 'login':
        if (method !== 'POST') throw methodNotAllowed(['POST']);
        return handleLogin(request, ctx);
      case 'logout':
        if (method !== 'POST') throw methodNotAllowed(['POST']);
        return handleLogout(request, ctx);
      case 'reset-request':
        if (method !== 'POST') throw methodNotAllowed(['POST']);
        return handleResetRequest(request, ctx);
      case 'reset':
        if (method !== 'POST') throw methodNotAllowed(['POST']);
        return handleReset(request, ctx);
      case 'confirm':
        if (method !== 'POST') throw methodNotAllowed(['POST']);
        return handleConfirm(request, ctx);
      default:
        throw new HttpError(404, 'Unbekannter Pfad.');
    }
  }

  if (rest[0] !== 'parties') {
    throw new HttpError(404, 'Unbekannter Pfad.');
  }

  const partyRest = rest.slice(1);

  // /api/parties
  if (partyRest.length === 0) {
    if (method !== 'POST') throw methodNotAllowed(['POST']);
    return handleCreateParty(request, ctx);
  }

  const id = partyRest[0];
  if (!UUID_RE.test(id)) throw new HttpError(400, 'Ungültige Party-ID.');

  // /api/parties/:id
  if (partyRest.length === 1) {
    if (method === 'GET') return handleGetParty(request, id, ctx);
    if (method === 'PATCH') return handleAdminPatch(request, id, ctx);
    if (method === 'DELETE') return handleDeleteParty(request, id, ctx);
    throw methodNotAllowed(['GET', 'PATCH', 'DELETE']);
  }

  // /api/parties/:id/join
  if (partyRest.length === 2 && partyRest[1] === 'join') {
    if (method !== 'POST') throw methodNotAllowed(['POST']);
    return handleJoinParty(request, id, ctx);
  }

  // /api/parties/:id/admin/start
  if (partyRest.length === 3 && partyRest[1] === 'admin' && partyRest[2] === 'start') {
    if (method !== 'POST') throw methodNotAllowed(['POST']);
    return handleAdminStart(request, id, ctx);
  }

  // /api/parties/:id/participants/:pid
  if (partyRest.length === 3 && partyRest[1] === 'participants') {
    const pid = partyRest[2];
    if (!UUID_RE.test(pid)) throw new HttpError(400, 'Ungültige Teilnehmer-ID.');
    if (method !== 'PUT') throw methodNotAllowed(['PUT']);
    return handleUpdateParticipant(request, id, pid, ctx);
  }

  throw new HttpError(404, 'Unbekannter Pfad.');
}

export const worker = {
  async fetch(
    request: Request,
    env: Env,
    _cfContext: unknown = {},
    options: WorkerOptions = {},
  ): Promise<Response> {
    const now = options.now ?? (() => Date.now());
    const ctx: HandlerCtx = {
      env,
      now,
      mailer: options.mailer !== undefined ? options.mailer : createResendMailer(env.RESEND_API_KEY),
      rateLimit: {
        apiPerMin: options.rateLimit?.apiPerMin ?? API_PER_MIN,
        loginLimit: options.rateLimit?.loginLimit ?? LOGIN_LIMIT,
        loginWindowMs: options.rateLimit?.loginWindowMs ?? LOGIN_WINDOW_MS,
        resetRequestLimit:
          options.rateLimit?.resetRequestLimit ?? RESET_REQUEST_LIMIT,
        resetRequestWindowMs:
          options.rateLimit?.resetRequestWindowMs ?? RESET_REQUEST_WINDOW_MS,
      },
    };
    const cors = corsHeaders(request.headers.get('Origin'));

    // CORS-Preflight: direkt beantworten, ohne KV zu berühren.
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      const path = new URL(request.url).pathname;
      if (path.startsWith('/api/')) {
        const ip = clientIp(request);
        const rl = await checkRateLimit(
          env.PARTY_KV,
          `api:${ip}`,
          ctx.rateLimit.apiPerMin,
          API_WINDOW_MS,
          now(),
        );
        if (!rl.allowed) {
          throw new HttpError(429, 'Zu viele Anfragen – bitte später erneut versuchen.', {
            retryAfterSeconds: Math.ceil(rl.retryAfterMs / 1000),
          });
        }
      }
      const response = await route(request, ctx);
      return withCors(response, cors);
    } catch (error) {
      if (error instanceof HttpError) {
        return withCors(jsonError(error.status, error.message, error.extra), cors);
      }
      console.error('Unerwarteter Fehler:', error);
      return withCors(jsonError(500, 'Interner Fehler.'), cors);
    }
  },
};

export default worker;
