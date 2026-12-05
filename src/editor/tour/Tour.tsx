// Guided tour overlay: dims the screen except the part being explained, with a card next to it.
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { showPanel } from '../layout';
import { TOUR_STEPS } from './steps';
import { setTourStep, tourState } from './tourState';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const PAD = 6;
const CARD_W = 340;

function targetRect(sel: string | undefined): Rect | null {
  if (!sel) return null;
  const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.offsetParent !== null);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
}

/** Card position: beside the target where there is room, else over it; centred without a target. */
function cardPos(r: Rect | null, cardH: number): { left: number; top: number } {
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (!r) return { left: (W - CARD_W) / 2, top: (H - cardH) / 2 };
  const clampY = (y: number) => Math.max(12, Math.min(H - cardH - 12, y));
  const clampX = (x: number) => Math.max(12, Math.min(W - CARD_W - 12, x));
  if (r.x + r.w + 16 + CARD_W < W) return { left: r.x + r.w + 16, top: clampY(r.y) };
  if (r.x - 16 - CARD_W > 0) return { left: r.x - 16 - CARD_W, top: clampY(r.y) };
  if (r.y + r.h + 16 + cardH < H) return { left: clampX(r.x), top: r.y + r.h + 16 };
  if (r.y - 16 - cardH > 0) return { left: clampX(r.x), top: r.y - 16 - cardH };
  return { left: clampX(r.x + r.w / 2 - CARD_W / 2), top: clampY(r.y + r.h / 2 - cardH / 2) };
}

function TourOverlay({ index }: { index: number }) {
  const step = TOUR_STEPS[index];
  const [rect, setRect] = useState<Rect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(180);
  const last = index === TOUR_STEPS.length - 1;

  // open the step's panel, then follow the target (panels can move, the window can resize)
  useEffect(() => {
    if (step.panel) showPanel(step.panel);
    let raf = 0;
    const track = () => {
      const r = targetRect(step.target);
      setRect((old) => (old && r && old.x === r.x && old.y === r.y && old.w === r.w && old.h === r.h ? old : r));
      raf = requestAnimationFrame(track);
    };
    raf = requestAnimationFrame(track);
    return () => cancelAnimationFrame(raf);
  }, [step]);
  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight);
  }, [index, rect]);
  useEffect(() => {
    card.current?.querySelector<HTMLElement>('.tour-next')?.focus();
  }, [index]);

  const go = (d: number) => setTourStep(index + d >= TOUR_STEPS.length ? null : Math.max(0, index + d));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setTourStep(null);
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const pos = cardPos(rect, cardH);
  return (
    <div className="tour" onKeyDown={onKey}>
      <svg className="tour-shade" width="100%" height="100%" aria-hidden="true">
        <defs>
          <mask id="tour-hole">
            <rect width="100%" height="100%" fill="white" />
            {rect && <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={8} fill="black" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(5,6,10,0.72)" mask="url(#tour-hole)" />
      </svg>
      {rect && <div className="tour-ring" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
      <div ref={card} className="tour-card" role="dialog" aria-modal="true" aria-label={step.title} style={{ left: pos.left, top: pos.top, width: CARD_W }}>
        <div className="tour-count muted small">
          {index + 1} / {TOUR_STEPS.length}
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-buttons">
          <button className="link-btn" onClick={() => setTourStep(null)}>
            {last ? 'Close' : 'Skip tour'}
          </button>
          <span className="spacer" />
          {index > 0 && <button onClick={() => go(-1)}>Back</button>}
          <button className="primary tour-next" onClick={() => go(1)}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TourHost() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    tourState.listeners.add(force);
    return () => void tourState.listeners.delete(force);
  }, []);
  return tourState.step === null ? null : <TourOverlay index={tourState.step} />;
}
