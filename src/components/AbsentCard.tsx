import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { encryptAssignment, supportsWebCrypto } from '../lib/crypto';
import { buildRevealUrl, copyToClipboard, mailtoUrl, whatsappUrl } from '../lib/share';

interface Props {
  name: string;
  /** Der Name der Person, für die diese Person schenkt (die „eigene“ Zuteilung). */
  recipientName: string;
}

/** Karte für eine abwesende Person: QR-Code + Link, kopierbar, teilbar. */
export default function AbsentCard({ name, recipientName }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!supportsWebCrypto()) {
      setError(
        'Persönliche Links für Abwesende funktionieren nur über HTTPS – diese App wird aktuell über HTTP ausgeliefert. Hier geht’s mit „Pass-the-Phone“.',
      );
      return;
    }
    (async () => {
      try {
        const token = await encryptAssignment(recipientName);
        const u = buildRevealUrl(token);
        if (!active) return;
        setUrl(u);
        const dataUrl = await QRCode.toDataURL(u, {
          width: 220,
          margin: 1,
          color: { dark: '#123f2c', light: '#ffffff' },
        });
        if (active) setQr(dataUrl);
      } catch {
        if (active) setError('Der Link konnte nicht erzeugt werden.');
      }
    })();
    return () => {
      active = false;
    };
  }, [recipientName]);

  const copy = async () => {
    if (!url) return;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopied(true);
      setError(null);
      setTimeout(() => setCopied(false), 2000);
    } else {
      setError('Kopieren nicht möglich – Link bitte manuell markieren.');
    }
  };

  return (
    <div className="card absent-card">
      <h4>
        {name} <span className="badge">abwesend</span>
      </h4>

      {error && !url ? (
        <div className="alert error" role="alert">
          {error}
        </div>
      ) : !url ? (
        <p className="hint">Persönlicher Link wird erzeugt …</p>
      ) : (
        <>
          {qr && (
            <img
              className="qr"
              src={qr}
              alt={`QR-Code für die Zuteilung von ${name}`}
              width={170}
              height={170}
            />
          )}
          <p className="link-text">{url}</p>
          <div className="btn-row">
            <button className="btn" onClick={copy}>
              {copied ? '✓ Kopiert' : '📋 Link kopieren'}
            </button>
            <a className="btn" href={whatsappUrl(url)} target="_blank" rel="noreferrer">
              💬 WhatsApp
            </a>
            <a className="btn" href={mailtoUrl(url)}>
              ✉️ E-Mail
            </a>
          </div>
          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}
        </>
      )}
    </div>
  );
}
