'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

type Props = {
  stage: string;
  locationReady: boolean;
  craving: string;
  hasResults: boolean;
  searching: boolean;
  restaurantOpen: boolean;
  onSkipCraving: () => void;
  onCloseRestaurant: () => void;
  onNewSearch: () => void;
  onClose: () => Promise<void>;
};
const steps = [
  { target: '.search-composer .location-search', title: 'Choose where to eat', text: 'Choose an address or use your location in the highlighted section. If your saved home is already selected, confirm it to continue.' },
  { target: '.new-search-query', title: 'What are you craving?', text: 'Type a dish, cuisine, or restaurant name in the highlighted field. Try noodles or dumplings, or choose “Show me everything” below.' },
  { target: '.search-composer .filters', title: 'Make the search yours', text: 'These controls set your distance, price, cuisine, and food type. We start at 1 km. Adjust anything you like, or keep the defaults.' },
  { target: '.new-search-start', title: 'Start your first search', text: 'Press the highlighted Start search button when you’re ready. Your first search may take up to a minute, flavor awaits!' },
  { target: '.search-toolbar', title: 'Flavor awaits!', text: 'Your first search may take up to a minute, flavor awaits! Places appear as we find them, and the spinner stays visible while we check the food details.' },
  { target: '.restaurant-list .restaurant-card:first-child .restaurant-title', title: 'Take a closer look', text: 'Select the highlighted restaurant name to open its food details, review evidence, hours, and directions.' },
  { target: '.detail-dialog .restaurant-actions', title: 'Keep a place or choose your meal', text: 'Save bookmarks a place, Like and Dislike shape your recommendations, and Eat here records your meal choice so we can ask how it was next time. You can try these controls now, or continue without choosing. Anything you save during the demo is removed when it ends.' },
  { target: '.bottom-nav', title: 'Find your way around', text: 'Explore returns to your search, Saved keeps your bookmarked and liked places, and Taste lets you change your favorites. Home, Options, and Account (Save my list until you make an account) are at the top whenever you need them.' },
];

export default function FirstSearchTutorial({ stage, locationReady, craving, hasResults, searching, restaurantOpen, onSkipCraving, onCloseRestaurant, onNewSearch, onClose }: Props) {
  const [step, setStep] = useState(stage === 'explore' ? hasResults ? 5 : 4 : 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const [cursorStyle, setCursorStyle] = useState<CSSProperties>({ display: 'none' });
  const [dialogHost, setDialogHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setDialogHost(restaurantOpen ? document.querySelector<HTMLElement>('.detail-dialog') : null); }, [restaurantOpen]);
  const [placement, setPlacement] = useState<{ style: CSSProperties; side: string }>({ style: { visibility: 'hidden' }, side: 'below' });
  const active = stage === 'location' || stage === 'explore';
  const empty = step === 4 && !searching && !hasResults;
  const lesson = steps[step];

  useEffect(() => {
    if (!active) return;
    if (stage === 'location' && step >= 4) setStep(0);
    else if (stage === 'explore' && step < 4) setStep(hasResults ? 5 : 4);
    else if (step === 4 && hasResults) setStep(5);
    else if (step === 5 && restaurantOpen) setStep(6);
    else if (step === 6 && !restaurantOpen) setStep(7);
  }, [active, stage, step, hasResults, restaurantOpen]);

  useLayoutEffect(() => {
    if (!active) return;
    let target = document.querySelector<HTMLElement>(lesson.target);
    const card = panel.current;
    if (!target || !card) return;
    let describedBy: string | null = null;
    const mark = (element: HTMLElement) => {
      element.classList.add('tutorial-target');
      describedBy = element.getAttribute('aria-describedby');
      element.setAttribute('aria-describedby', [describedBy, 'tutorial-description'].filter(Boolean).join(' '));
    };
    const unmark = (element: HTMLElement) => {
      element.classList.remove('tutorial-target');
      if (describedBy) element.setAttribute('aria-describedby', describedBy); else element.removeAttribute('aria-describedby');
    };
    mark(target);
    // The page stays interactive; only the current control is outlined.
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
    // Leave room below tall filter sections on narrow screens.
    const initial = target.getBoundingClientRect();
    const guideHeight = card.getBoundingClientRect().height;
    const bottomInset = () => window.innerWidth <= 950 && stage === 'explore' ? 144 : 76;
    if (window.innerWidth < 760 && initial.bottom + guideHeight + 32 > window.innerHeight - bottomInset() && initial.top - guideHeight < 32) {
      window.scrollBy({ top: initial.top - 16, behavior: 'instant' });
    }
    // The guide and the tap cue sit in the page itself (position: absolute), so they scroll with the content
    // instead of being chased by a scroll handler, which lagged behind in phone in-app browsers like LinkedIn's.
    // Measurements are in viewport terms, so convert them to the coordinates of the box they're placed in.
    const origin = () => {
      const parent = card.offsetParent as HTMLElement | null;
      if (!parent || parent === document.body && getComputedStyle(parent).position === 'static') return { x: -window.scrollX, y: -window.scrollY };
      const box = parent.getBoundingClientRect();
      return { x: box.left + parent.clientLeft - parent.scrollLeft, y: box.top + parent.clientTop - parent.scrollTop };
    };
    // Keep the side chosen for this step, so typing (and the suggestions list growing) doesn't flip the guide around.
    let lockedSide: string | null = null;
    function position() {
      if (!target || !card) return;
      // Some answers re-render the highlighted section (Use my location replaces it), so follow the new one.
      if (!target.isConnected) {
        const next = document.querySelector<HTMLElement>(lesson.target);
        if (!next) return;
        observer.unobserve(target); target = next; mark(target); observer.observe(target);
      }
      const rect = target.getBoundingClientRect();
      const width = Math.min(360, window.innerWidth - 32);
      const height = card.getBoundingClientRect().height;
      const bottomLimit = window.innerHeight - bottomInset();
      const clickSelectors = [
        '.search-composer .location-search input', '#new-food-query', '.search-composer .filters select',
        '.new-search-start .primary', null, '.restaurant-list .restaurant-card:first-child .restaurant-title',
        '.detail-dialog .save-button', '.bottom-nav button',
      ];
      const clickTarget = clickSelectors[step] ? document.querySelector<HTMLElement>(clickSelectors[step]!) : null;
      const clickRect = clickTarget?.getBoundingClientRect();
      const at = origin();
      setCursorStyle(clickRect && clickRect.width > 0 ? { left: clickRect.left + clickRect.width / 2 - 4 - at.x, top: clickRect.top + clickRect.height / 2 - 2 - at.y } : { display: 'none' });
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16));
      const below = rect.bottom + 16;
      const above = rect.top - height - 16;
      let side = lockedSide;
      if (!side) {
        // On wider screens, keep the guide beside the live form or dialog.
        if (rect.right + width + 32 <= window.innerWidth) side = 'right';
        else if (below + height <= bottomLimit || above < 16) side = 'below';
        else side = 'above';
        lockedSide = side;
      }
      if (side === 'right') { setPlacement({ style: { top: rect.top - at.y, left: rect.right + 16 - at.x, width }, side }); return; }
      setPlacement({ style: { top: (side === 'below' ? below : above) - at.y, left: left - at.x, width }, side });
    }
    const observer = new ResizeObserver(() => position());
    position();
    observer.observe(card);
    // Follow the target when it moves within the page: it can grow, be re-rendered, or shift when something above it
    // loads or a web font swaps in. This compares positions in page terms once a frame, so ordinary scrolling (which
    // moves the page and the guide together) never triggers anything.
    const where = () => {
      if (!target?.isConnected) return 'gone';
      const box = target.getBoundingClientRect(), at = origin();
      return [box.top - at.y, box.left - at.x, box.width, box.height].map(Math.round).join();
    };
    let last = where(), frame = 0;
    const watch = () => { const now = where(); if (now !== last) { position(); last = where(); } frame = requestAnimationFrame(watch); };
    frame = requestAnimationFrame(watch);
    // Only a width change (rotation, window resize) moves the guide. A phone keyboard opening changes the height
    // alone, and moving the guide then made it jump while someone was typing.
    let lastWidth = window.innerWidth;
    const resized = () => { if (window.innerWidth === lastWidth) return; lastWidth = window.innerWidth; lockedSide = null; position(); };
    window.addEventListener('resize', resized);
    return () => {
      if (target) unmark(target);
      cancelAnimationFrame(frame);
      observer.disconnect(); window.removeEventListener('resize', resized);
    };
  }, [active, lesson.target, empty, dialogHost, step, stage]);

  async function finish() {
    setSaving(true); setError('');
    try { await onClose(); } catch { setError('We couldn’t save that yet. Please try again.'); } finally { setSaving(false); }
  }
  if (!active) return null;
  const coach = <><aside ref={panel} className="tutorial-coach" role="region" aria-labelledby="tutorial-title" style={placement.style} data-step={step} data-side={placement.side}>
    <span className="tutorial-pointer" aria-hidden="true" /><div className="tutorial-coach-content">
    <p className="eyebrow">Demo · {step + 1} of {steps.length}</p>
    <div aria-live="polite" aria-atomic="true"><h2 id="tutorial-title">{empty ? 'Try another search' : lesson.title}</h2><p id="tutorial-description">{empty ? 'No places are available for this search yet. Try a different area or a wider distance, then start again. You can also skip the tour and explore on your own.' : lesson.text}</p></div>
    {error && <p role="alert">{error}</p>}
    <div className="tutorial-coach-actions">
      {step === 0 && <button className="button primary" disabled={!locationReady} onClick={() => setStep(1)}>Use this area</button>}
      {step === 1 && <><button className="button primary" disabled={!craving.trim()} onClick={() => setStep(2)}>Use this craving</button><button className="text-button" onClick={() => { onSkipCraving(); setStep(2); }}>Show me everything</button></>}
      {step === 2 && <button className="button primary" onClick={() => setStep(3)}>Keep these filters</button>}
      {empty && <button className="button primary" onClick={() => { setStep(0); onNewSearch(); }}>Try a new search</button>}
      {step === 6 && <button className="button primary" onClick={() => { onCloseRestaurant(); setStep(7); }}>Back to results</button>}
      {step === 7 && <button className="button primary" disabled={saving} onClick={() => void finish()}>{saving ? 'Saving…' : 'Finish tutorial'}</button>}
    </div></div>
  </aside>
  <button className={`button tutorial-skip${stage === 'explore' ? ' with-navigation' : ''}`} disabled={saving} onClick={() => void finish()}>Skip tutorial</button>
  <span className="tutorial-click-cue" style={cursorStyle} aria-hidden="true"><span className="tutorial-click-ring" /><span className="tutorial-tap-dot" /><img src="/images/tutorial/click-pointer.svg" alt="" width="48" height="48" /></span>
  </>;
  return restaurantOpen && dialogHost ? createPortal(coach, dialogHost) : coach;
}
