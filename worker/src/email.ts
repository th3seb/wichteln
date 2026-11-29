/**
 * E-Mail-Versand (Passwort-Reset & E-Mail-Bestätigung) über die Resend-REST-API.
 *
 * Der Worker kann kein SMTP, daher REST: `POST https://api.resend.com/emails`.
 * Der API-Key liegt als Worker-Secret (`RESEND_API_KEY`) und wird nie an
 * die Client-Seite weitergegeben.
 *
 * Hinweis: Ohne verifizierte Domain sendet Resend mit der Onboarding-Adresse
 * `onboarding@resend.dev` (Free Tier). Nach einer Domain-Verifizierung bei
 * Resend kann die `from`-Adresse hier auf eine @th3seb.com-Adresse geändert
 * werden.
 */

/** Basis-URL der statischen App (Ziel der Reset-Links im E-Mail-Body). */
export const APP_BASE = 'https://wichteln.th3seb.com';

/** Abstraktion über den E-Mail-Versand (injizierbar für Tests). */
export interface SendEmail {
  (to: string, subject: string, html: string): Promise<void>;
}

/**
 * Erzeugt einen Resend-Mailer. Liefert `null`, wenn kein API-Key gesetzt
 * ist (dann antworten Reset-Anfragen mit 503 statt fehlerhafter Mails).
 */
export function createResendMailer(apiKey: string | undefined): SendEmail | null {
  if (!apiKey) return null;
  return async (to: string, subject: string, html: string): Promise<void> => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Wichtel <onboarding@resend.dev>',
        to,
        subject,
        html,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Resend antwortete mit ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
      );
    }
  };
}

/** E-Mail-Body (HTML) für die Passwort-Reset-Anfrage. */
export function resetEmailHtml(resetUrl: string): string {
  return `<!doctype html>
<html lang="de">
<body style="font-family: sans-serif; color: #222; max-width: 600px; margin: 2rem auto;">
  <h2>Passwort-Reset beim Wichteln</h2>
  <p>Hallo,</p>
  <p>du hast (oder jemand anderes) ein Passwort-Reset für dein Wichtel-Konto angefordert.</p>
  <p>
    Setze dein neues Passwort hier:&nbsp;
    <a href="${resetUrl}">${resetUrl}</a>
  </p>
  <p>
    Der Link ist nur 15 Minuten gültig und kann nur einmal verwendet werden.
    Wenn du das Reset nicht angefordert hast, ignoriere diese E-Mail –
    dein Passwort bleibt unverändert.
  </p>
  <p>Viele Grüße<br>deine Wichtel-Party</p>
</body>
</html>`;
}

/** E-Mail-Body (HTML) für die E-Mail-Bestätigung nach der Registrierung. */
export function confirmationEmailHtml(confirmUrl: string): string {
  return `<!doctype html>
<html lang="de">
<body style="font-family: sans-serif; color: #222; max-width: 600px; margin: 2rem auto;">
  <h2>Bestätige deine E-Mail beim Wichteln</h2>
  <p>Hallo,</p>
  <p>du hast (oder jemand anderes) ein Wichtel-Konto mit dieser E-Mail-Adresse angelegt.</p>
  <p>
    Bestätige deine E-Mail hier:&nbsp;
    <a href="${confirmUrl}">${confirmUrl}</a>
  </p>
  <p>
    Der Link ist nur 30 Minuten gültig und kann nur einmal verwendet werden.
    Wenn du das Konto nicht angelegt hast, ignoriere diese E-Mail.
  </p>
  <p>Viele Grüße<br>deine Wichtel-Party</p>
</body>
</html>`;
}
