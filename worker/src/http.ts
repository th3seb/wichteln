/**
 * HTTP-Helfer: Fehler-Typ, JSON-Antworten, CORS und Body-Validierung.
 */

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function json(body: unknown, status: number, statusText?: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function jsonOk(data: unknown, status = 200): Response {
  return json(data, status);
}

export function jsonError(status: number, error: string, extra?: Record<string, unknown>): Response {
  const body: Record<string, unknown> = { error };
  if (extra) Object.assign(body, extra);
  return json(body, status);
}

/**
 * Erlaubte CORS-Origin (die statische App). localhost/127.0.0.1 und das
 * gesamte LAN-Netz 192.168.1.0/24 (beliebiger Port) sind für Tests erlaubt.
 */
const ALLOWED_HOSTS = ['wichteln.th3seb.com', 'th3seb.github.io'];

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname;
  if (ALLOWED_HOSTS.includes(host)) return true;
  if (host === 'localhost' || host === '127.0.0.1') return true;
  if (host.startsWith('192.168.1.')) return true; // LAN /24
  return false;
}

/**
 * CORS-Header für die Antwort. Ohne erlaubten Origin werden keine
 * Access-Control-Header gesetzt (die Anfrage ist dann ohnehin nicht
 * cross-origin aus einer erlaubten App).
 */
export function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !isAllowedOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** Fügt CORS-Header zu einer bestehenden Antwort hinzu (neue Response, gleicher Body). */
export function withCors(response: Response, cors: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Client-IP (über Proxy-Header von Cloudflare). */
export function clientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * Liest und parst einen JSON-Body. Leerer Body → leeres Objekt.
 * Ungültiges JSON oder kein Objekt → HttpError(400).
 */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Ungültiger JSON-Body.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Der Body muss ein JSON-Objekt sein.');
  }
  return parsed as Record<string, unknown>;
}

interface StringOpts {
  min?: number;
  max?: number;
  allowEmpty?: boolean;
}

/**
 * Liest einen optionalen String-Body-Feld. `undefined`, wenn das Feld fehlt;
 * `HttpError(400)`, wenn es vorhanden, aber ungültig ist.
 */
export function getString(
  body: Record<string, unknown>,
  field: string,
  opts: StringOpts = {},
): string | undefined {
  if (!(field in body) || body[field] === undefined || body[field] === null) return undefined;
  const value = body[field];
  if (typeof value !== 'string') throw new HttpError(400, `„${field}" muss ein Textfeld sein.`);
  if (opts.min !== undefined && value.length < opts.min) {
    throw new HttpError(400, `„${field}" ist zu kurz (min. ${opts.min} Zeichen).`);
  }
  if (opts.max !== undefined && value.length > opts.max) {
    throw new HttpError(400, `„${field}" ist zu lang (max. ${opts.max} Zeichen).`);
  }
  if (!opts.allowEmpty && value.length === 0) {
    throw new HttpError(400, `„${field}" darf nicht leer sein.`);
  }
  return value;
}

interface NumberOpts {
  min?: number;
  max?: number;
  integer?: boolean;
}

/** Liest ein optionales Zahlen-Body-Feld. `undefined`, wenn es fehlt. */
export function getNumber(
  body: Record<string, unknown>,
  field: string,
  opts: NumberOpts = {},
): number | undefined {
  if (!(field in body) || body[field] === undefined || body[field] === null) return undefined;
  const raw = body[field];
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num)) throw new HttpError(400, `„${field}" muss eine Zahl sein.`);
  if (opts.integer && !Number.isInteger(num)) {
    throw new HttpError(400, `„${field}" muss eine ganze Zahl sein.`);
  }
  if (opts.min !== undefined && num < opts.min) {
    throw new HttpError(400, `„${field}" ist zu klein (min. ${opts.min}).`);
  }
  if (opts.max !== undefined && num > opts.max) {
    throw new HttpError(400, `„${field}" ist zu groß (max. ${opts.max}).`);
  }
  return num;
}

/**
 * Extrahiert den Session-Token aus dem Authorization-Header (Bearer).
 * Session-Tokens werden ausschließlich per Header übergeben.
 */
export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (match) {
    const token = match[1].trim();
    if (token.length > 0) return token;
  }
  return null;
}
