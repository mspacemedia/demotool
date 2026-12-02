import { describe, expect, it } from 'vitest';
import { Flock, type FlockSettings } from './flock';

// 200 births over the first second, scattered with random headings
const births = (() => {
  const data = new Float32Array(200 * 8);
  for (let i = 0; i < 200; i++) {
    const r = (k: number) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
    data.set([i / 200, r(1) * 2, r(2) * 2, r(3) * 2, r(4) * 2, r(5) * 2, r(6) * 2, i], i * 8);
  }
  return { data, count: 200 };
})();
const settings = (): FlockSettings => ({
  separation: 1, alignment: 2, cohesion: 0.5, radius: 1, minSpeed: 1, maxSpeed: 3, home: 1, homePos: [0, 0, 0], range: 4,
  drag: 0, floorOn: false, floorY: 0, lifeOf: () => 100, force: null,
});

describe('flock', () => {
  it('gives the same flock however a frame is reached', () => {
    const a = new Flock();
    a.advance(300, births, settings);
    const b = new Flock();
    for (let k = 0; k <= 300; k += 7) b.advance(k, births, settings);
    b.advance(300, births, settings);
    const c = new Flock();
    c.advance(500, births, settings);
    c.advance(100, births, settings);
    c.advance(300, births, settings);
    expect(Array.from(b.pos.slice(0, b.n * 3))).toEqual(Array.from(a.pos.slice(0, a.n * 3)));
    expect(Array.from(c.pos.slice(0, c.n * 3))).toEqual(Array.from(a.pos.slice(0, a.n * 3)));
    expect(a.n).toBe(200);
  });

  it('neighbours line up and keep their distance', () => {
    const f = new Flock();
    f.advance(600, births, settings);
    // mean alignment with neighbours within the sight radius
    let dots = 0, pairs = 0, close = 0;
    for (let i = 0; i < f.n; i++)
      for (let j = i + 1; j < f.n; j++) {
        const d = Math.hypot(f.pos[i * 3] - f.pos[j * 3], f.pos[i * 3 + 1] - f.pos[j * 3 + 1], f.pos[i * 3 + 2] - f.pos[j * 3 + 2]);
        if (d > 1) continue;
        const vi = [f.vel[i * 3], f.vel[i * 3 + 1], f.vel[i * 3 + 2]], vj = [f.vel[j * 3], f.vel[j * 3 + 1], f.vel[j * 3 + 2]];
        dots += (vi[0] * vj[0] + vi[1] * vj[1] + vi[2] * vj[2]) / (Math.hypot(...vi) * Math.hypot(...vj));
        pairs++;
        if (d < 0.05) close++;
      }
    expect(pairs).toBeGreaterThan(50);
    expect(dots / pairs).toBeGreaterThan(0.7);
    expect(close / pairs).toBeLessThan(0.05);
  });
});
