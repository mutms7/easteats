'use client';

import { useState } from 'react';

// Shown on the sign-in screen inside social apps' built-in browsers (see inAppBrowser in ui-helpers).
// Google blocks sign-in there, so this points people to their real browser, with email as the fallback.
export default function InAppBrowserNotice({ app, emailReady }: { app: string; emailReady: boolean }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const where = app === 'this app' ? 'this app’s built-in browser' : `${app}’s built-in browser`;
  async function copy() {
    try { await navigator.clipboard.writeText(`${window.location.origin}/`); setCopied('copied'); }
    catch { setCopied('failed'); }
  }
  return <div className="in-app-notice" role="note">
    <p className="in-app-title">You’re in {where}.</p>
    <p>Google sign-in doesn’t work here. For the smoothest start, open East Eats in Safari or Chrome{emailReady ? ', or sign up with email below' : ''}.</p>
    <p className="small">Tap the ••• or ⋮ menu at the top of the screen, then choose Open in browser.</p>
    <div className="in-app-actions"><button type="button" className="button" onClick={() => { void copy(); }}>Copy link</button><span className="small" role="status">{copied === 'copied' ? 'Link copied. Paste it into your browser.' : copied === 'failed' ? 'Copy easteats.vercel.app into your browser.' : ''}</span></div>
  </div>;
}
