/**
 * Helfer für den persönlichen Link (kopieren, WhatsApp, E-Mail).
 * Der geheime Teil steckt ausschließlich im URL-Fragment.
 */

/** Baut die vollständige, teilbare URL aus Basis-URL + verschlüsseltem Token. */
export function buildRevealUrl(token: string): string {
  return `${window.location.origin}${window.location.pathname}#/view/${token}`;
}

/** Kopiert Text in die Zwischenablage (mit Fallback für ältere Browser). */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* Fallback unten */
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

/** WhatsApp-Share-Link mit der Zuteilung als Text. */
export function whatsappUrl(link: string): string {
  const text = `Dein persönlicher Wichtel-Link – nur für dich, zeigt nur deine Zuteilung:\n${link}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Mailto-Link mit der Zuteilung im Text. */
export function mailtoUrl(link: string): string {
  const subject = 'Dein persönlicher Wichtel-Link';
  const body =
    'Hallo,\n\n' +
    'hier ist dein persönlicher Wichtel-Link. Er zeigt nur deine Zuteilung; ' +
    'ohne diesen Link ist sie nicht zu sehen.\n\n' +
    `${link}\n\nViel Spaß und frohe Weihnachten! 🎄`;
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
