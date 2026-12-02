// Draggable tone curves in the Inspector (Curves effect, or any shader with `[expose, curve("name")]` vec2
// points). Each point is an ordinary param, so it keeps its keyframes and modulators; this only draws and drags.
import { useRef } from 'react';
import type { ParamSpec } from '../../engine/paramSpec';
import { evalTone, type CurvePoint } from '../../engine/toneCurve';
import { beginGesture, endGesture } from '../store/store';

export interface CurveGroup {
  name: string;
  specs: ParamSpec[];
}

/** Split a run of curve point specs into one group per curve name, in order. */
export function curveGroups(specs: ParamSpec[]): CurveGroup[] {
  const out: CurveGroup[] = [];
  for (const sp of specs) {
    const g = out.find((x) => x.name === sp.curve);
    if (g) g.specs.push(sp);
    else out.push({ name: sp.curve ?? '', specs: [sp] });
  }
  return out;
}

export function curveColour(name: string): string {
  const n = name.toLowerCase();
  if (n === 'red' || n === 'r') return '#ff5a5a';
  if (n === 'green' || n === 'g') return '#4fd66b';
  if (n === 'blue' || n === 'b') return '#5a9bff';
  return '#e8e8ee';
}

const SIZE = 220;
const PAD = 8;

export function ToneCurveWidget({
  groups,
  active,
  onActive,
  value,
  onSet,
  keyed,
  onKey,
}: {
  groups: CurveGroup[];
  active: number;
  onActive: (i: number) => void;
  /** current (animated) value of a point */
  value: (spec: ParamSpec) => number[];
  onSet: (spec: ParamSpec, v: number[]) => void;
  /** key state of the active curve: none, animated somewhere, or a key at the playhead */
  keyed: 'none' | 'automated' | 'keyed';
  onKey: () => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const g = groups[Math.min(active, groups.length - 1)];
  const pts = (grp: CurveGroup): CurvePoint[] => grp.specs.map((s) => [value(s)[0], value(s)[1]]);
  const toPx = (p: CurvePoint) => [PAD + p[0] * (SIZE - 2 * PAD), SIZE - PAD - p[1] * (SIZE - 2 * PAD)];
  const path = (grp: CurveGroup) => {
    const p = pts(grp);
    let d = '';
    for (let i = 0; i <= 96; i++) {
      const x = i / 96;
      const [px, py] = toPx([x, Math.min(1, Math.max(0, evalTone(p, x)))]);
      d += `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`;
    }
    return d;
  };

  const drag = (e: React.PointerEvent, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const el = svg.current;
    if (!el) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    beginGesture();
    const p = pts(g);
    const lo = idx > 0 ? p[idx - 1][0] + 0.01 : 0;
    const hi = idx < p.length - 1 ? p[idx + 1][0] - 0.01 : 1;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * SIZE;
      const y = ((ev.clientY - r.top) / r.height) * SIZE;
      const nx = Math.min(hi, Math.max(lo, (x - PAD) / (SIZE - 2 * PAD)));
      const ny = Math.min(1, Math.max(0, (SIZE - PAD - y) / (SIZE - 2 * PAD)));
      onSet(g.specs[idx], [Number(nx.toFixed(4)), Number(ny.toFixed(4))]);
    };
    const target = e.target as Element;
    const up = () => {
      target.removeEventListener('pointermove', move as EventListener);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      endGesture();
    };
    target.addEventListener('pointermove', move as EventListener);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  const reset = () => {
    beginGesture();
    for (const s of g.specs) onSet(s, s.default.slice());
    endGesture();
  };

  return (
    <div className="tone-curve">
      <div className="tone-curve-bar">
        <button className={`key key-${keyed}`} title={keyed === 'keyed' ? 'Remove the keys of this curve at the playhead' : 'Key every point of this curve at the playhead'} onClick={onKey}>
          {keyed === 'keyed' ? '◆' : keyed === 'automated' ? '◈' : '◇'}
        </button>
        {groups.length > 1 &&
          groups.map((grp, i) => (
            <button key={grp.name} className={`tone-tab ${i === active ? 'on' : ''}`} style={{ color: curveColour(grp.name) }} onClick={() => onActive(i)}>
              {grp.name}
            </button>
          ))}
        <button className="tone-reset" title="Straighten this curve (back to the diagonal)" onClick={reset}>
          ↺
        </button>
      </div>
      <svg ref={svg} viewBox={`0 0 ${SIZE} ${SIZE}`} className="tone-curve-svg">
        <rect x={PAD} y={PAD} width={SIZE - 2 * PAD} height={SIZE - 2 * PAD} className="tone-bg" />
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f} className="tone-grid">
            <line x1={PAD + f * (SIZE - 2 * PAD)} y1={PAD} x2={PAD + f * (SIZE - 2 * PAD)} y2={SIZE - PAD} />
            <line x1={PAD} y1={PAD + f * (SIZE - 2 * PAD)} x2={SIZE - PAD} y2={PAD + f * (SIZE - 2 * PAD)} />
          </g>
        ))}
        <line x1={PAD} y1={SIZE - PAD} x2={SIZE - PAD} y2={PAD} className="tone-diag" />
        {groups.map((grp, i) => i !== active && <path key={grp.name} d={path(grp)} className="tone-other" stroke={curveColour(grp.name)} />)}
        <path d={path(g)} className="tone-line" stroke={curveColour(g.name)} />
        {pts(g).map((p, i) => {
          const [x, y] = toPx(p);
          return (
            <circle
              key={g.specs[i].name}
              cx={x}
              cy={y}
              r={6}
              className="tone-pt"
              stroke={curveColour(g.name)}
              onPointerDown={(e) => drag(e, i)}
              onDoubleClick={() => onSet(g.specs[i], g.specs[i].default.slice())}
            >
              <title>{`${g.specs[i].label ?? g.specs[i].name}: in ${p[0].toFixed(3)} → out ${p[1].toFixed(3)} (double-click resets)`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}
