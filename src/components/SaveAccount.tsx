'use client';

import { useEffect, useRef, useState } from 'react';
import EmailAccount, { type EmailMode } from './EmailAccount';
import InAppBrowserNotice from './InAppBrowserNotice';

type Options = { googleReady: boolean; emailReady: boolean; inApp: string | null; onSignedIn: () => void | Promise<void> };

// The ways a guest can turn their visit into an account. Whatever they pick, the server moves their
// tastes, lists, likes and saves into the account once it's signed in (src/server/guest.ts).
export function SaveAccountOptions({ googleReady, emailReady, inApp, onSignedIn, startMode = 'closed' }: Options & { startMode?: EmailMode }) {
  const [mode, setMode] = useState<EmailMode>(startMode);
  return <div className="save-account-options">
    {inApp && <InAppBrowserNotice app={inApp} emailReady={emailReady} />}
    {googleReady && !inApp && <a className="button login-button" href="/auth/login"><img src="/google-g.png" width="20" height="20" alt="" aria-hidden="true" />Continue with Google</a>}
    {emailReady && <EmailAccount mode={mode} onModeChange={setMode} openMode="signup" onSignedIn={async () => { setMode('closed'); await onSignedIn(); }} />}
    {!googleReady && !emailReady && <p className="small">Accounts are unavailable right now. Your list is still saved on this device.</p>}
  </div>;
}

// Asked once, after a guest's first search finishes. Dismissing it keeps everything on this device.
export function SavePrompt({ onClose, ...options }: Options & { onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { onClose(); return; }
      if (event.key !== 'Tab') return;
      const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea, select') ?? []);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('keydown', handleKey); previous?.focus(); };
  }, [onClose]);
  return <div className="dialog-backdrop save-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="save-dialog" role="dialog" aria-modal="true" aria-labelledby="save-title" aria-describedby="save-description" ref={dialog}>
      <h2 id="save-title" tabIndex={-1} ref={heading}>Save this search for next time?</h2>
      <p id="save-description">Make a free account and your list, tastes and likes come with you, on this device or any other.</p>
      <SaveAccountOptions {...options} />
      <button type="button" className="text-button save-dismiss" onClick={onClose}>Not now</button>
      <p className="small save-note">Your list stays on this device either way.</p>
    </div>
  </div>;
}

// The Account screen for guests: no sign-out (there's no account yet), the same ways to save, and a
// way to erase everything the guest has stored.
export function GuestAccount({ onErase, ...options }: Options & { onErase: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <section className="guest-account" aria-labelledby="guest-account-heading">
    <h2 id="guest-account-heading">Make a free account</h2>
    <p className="small">You’re using East Eats without an account, so your tastes and lists are saved on this device only. Make a free account, or sign in to one you already have, and they come with you.</p>
    <SaveAccountOptions {...options} />
    <div className="guest-erase">{confirming ? <><p className="small">This erases your tastes, lists, likes and saved places from East Eats. It can’t be undone.</p><div className="inline-actions"><button type="button" className="button" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await onErase(); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t go through. Please try again.'); setBusy(false); } }}>{busy ? 'Erasing…' : 'Erase everything'}</button><button type="button" className="text-button" disabled={busy} onClick={() => setConfirming(false)}>Keep it</button></div>{error && <p className="message error" role="alert">{error}</p>}</> : <button type="button" className="text-button" onClick={() => setConfirming(true)}>Erase my guest data</button>}</div>
  </section>;
}
