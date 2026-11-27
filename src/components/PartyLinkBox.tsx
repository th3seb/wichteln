import { useState } from 'react';
import { copyToClipboard } from '../lib/share';

interface Props {
  /** Kurze Beschriftung über dem Link (z. B. „Einladungslink“). */
  label: string;
  /** Vollständige URL, die kopiert/geteilt wird. */
  url: string;
  /** Zusätzlicher Hinweis unter dem Link. */
  hint?: string;
}

/** Zeigt einen teilbaren Link in einer Kopierbox an. */
export default function PartyLinkBox({ label, url, hint }: Props) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const ok = await copyToClipboard(url);
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="link-box">
      <div className="link-box-head">
        <span className="link-box-label">{label}</span>
        <button type="button" className="btn icon" onClick={copy}>
          {copied ? '✓ Kopiert' : 'Kopieren'}
        </button>
      </div>
      <div className="link-text">{url}</div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}
