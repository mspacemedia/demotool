import * as THREE from 'three';
import { fullscreenMaterial, type FullscreenPass } from './passes';

/*
 * Pixel sort: runs of pixels whose brightness is in a range are sorted along each row (or column).
 *
 * Every frame starts again from the input (no feedback), so it seeks and exports deterministically.
 * GPU plan, per row:
 *   1. prep: flag where a new run starts (an unsorted pixel is a run on its own; long runs are cut at maxLength)
 *   2. scan: prefix sum of the flags = run number of every pixel (log2 passes)
 *   3. key: run number + sort value (0..1). Sorting by this key keeps every pixel inside its own run.
 *   4. bitonic sort of the keys over the row padded to a power of two (log2·(log2+1)/2 passes)
 *   5. out: each pixel fetches the source pixel that sorted into its place
 * Elements are (source index, key) in an RG32F target: 8 bytes, and the output keeps HDR colour and alpha.
 */

const COMMON = `
uniform int axis; // 0 = rows, 1 = columns
uniform int len; // pixels along the axis; the rest up to the power of two is padding
ivec2 texel(int i, int c) { return axis == 0 ? ivec2(i, c) : ivec2(c, i); }
int along() { return axis == 0 ? int(gl_FragCoord.x) : int(gl_FragCoord.y); }
int across() { return axis == 0 ? int(gl_FragCoord.y) : int(gl_FragCoord.x); }
`;

const SAMPLE = `
uniform sampler2D tSrc;
uniform sampler2D tMask;
uniform int hasMask;
uniform vec2 srcSize;
uniform float lo;
uniform float hi;
uniform int invert;
uniform int sortBy;
uniform int reverse;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sortValue(vec3 c) {
  if (sortBy == 1) {
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
    if (d < 1e-5) return 0.0;
    float h = mx == c.r ? mod((c.g - c.b) / d, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
    return h / 6.0;
  }
  if (sortBy == 2) { float mx = max(c.r, max(c.g, c.b)); return mx > 1e-5 ? (mx - min(c.r, min(c.g, c.b))) / mx : 0.0; }
  if (sortBy == 3) return c.r;
  if (sortBy == 4) return c.g;
  if (sortBy == 5) return c.b;
  return lum(c);
}
bool sorted(int i, int c) {
  ivec2 t = texel(i, c);
  float l = lum(texelFetch(tSrc, t, 0).rgb);
  bool m = l >= lo && l <= hi;
  if (invert == 1) m = !m;
  if (hasMask == 1) m = m && lum(texture(tMask, (vec2(t) + 0.5) / srcSize).rgb) > 0.5;
  return m;
}
`;

const PREP = `${COMMON}${SAMPLE}
uniform float maxLen;
uniform float randomness;
float hash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
void main() {
  int i = along(), c = across();
  if (i >= len) { outColor = vec4(float(i), 1.0, 0.0, 0.0); return; }
  bool m = sorted(i, c);
  bool start = !m || i == 0 || !sorted(i - 1, c);
  if (maxLen >= 2.0) {
    float L = floor(max(2.0, maxLen * (1.0 - randomness * hash(float(c) + 0.37))));
    float off = floor(hash(float(c) * 1.31 + 7.1) * L * randomness);
    if (mod(float(i) + off, L) < 0.5) start = true;
  }
  outColor = vec4(float(i), start ? 1.0 : 0.0, 0.0, 0.0);
}
`;

// radix-4 Hillis-Steele scan: each pass sums 4 windows of length d
const SCAN = `${COMMON}
uniform sampler2D tPrev;
uniform int d;
void main() {
  int i = along(), c = across();
  vec2 s = texelFetch(tPrev, texel(i, c), 0).rg;
  for (int r = 1; r < 4; r++) if (i >= r * d) s.g += texelFetch(tPrev, texel(i - r * d, c), 0).g;
  outColor = vec4(s, 0.0, 0.0);
}
`;

const KEY = `${COMMON}${SAMPLE}
uniform sampler2D tPrev;
void main() {
  int i = along(), c = across();
  vec2 s = texelFetch(tPrev, texel(i, c), 0).rg;
  // padding sorts after everything, in order
  if (i >= len) { outColor = vec4(s.r, 1.0e7 + float(i), 0.0, 0.0); return; }
  float v = clamp(sortValue(texelFetch(tSrc, texel(i, c), 0).rgb), 0.0, 1.0);
  if (reverse == 1) v = 1.0 - v;
  outColor = vec4(s.r, s.g + v * 0.998, 0.0, 0.0);
}
`;

/**
 * Several consecutive bitonic steps (j = J, J/2, … J/2^(m-1)) in one pass: each fragment loads the 2^m elements
 * its own element meets in those steps, runs the little network on them and keeps its own. All the steps share
 * one direction, because bit k (which decides it) lies above every step bit. Generated unrolled, with plain
 * variables: dynamically indexed arrays are slow on ANGLE / D3D.
 */
function fusedSort(m: number): string {
  const n = 1 << m;
  const bits = [...Array(m).keys()];
  const L: string[] = [];
  L.push(`  int lowJ = J >> ${m - 1};`);
  L.push('  int mask = (2 * J - 1) - (lowJ - 1);');
  L.push('  int base = i & ~mask;');
  L.push('  bool asc = (base & k) == 0;');
  L.push(`  int own = ${bits.map((t) => `((i & (lowJ << ${t})) != 0 ? ${1 << t} : 0)`).join(' | ')};`);
  for (let e = 0; e < n; e++) {
    const off = bits.filter((t) => (e >> t) & 1).map((t) => `(lowJ << ${t})`).join(' + ') || '0';
    L.push(`  vec2 x${e} = texelFetch(tPrev, texel(base + ${off}, c), 0).rg;`);
  }
  for (let st = 0; st < m; st++) {
    const bit = 1 << (m - 1 - st);
    for (let e = 0; e < n; e++) {
      if (e & bit) continue;
      const p = e | bit;
      L.push(`  { bool sw = asc ? (x${p}.g < x${e}.g) : (x${e}.g < x${p}.g); vec2 t = x${e}; x${e} = sw ? x${p} : x${e}; x${p} = sw ? t : x${p}; }`);
    }
  }
  L.push('  vec2 r = x0;');
  for (let e = 1; e < n; e++) L.push(`  if (own == ${e}) r = x${e};`);
  L.push('  outColor = vec4(r, 0.0, 0.0);');
  return `${COMMON}
uniform sampler2D tPrev;
uniform int k;
uniform int J;
void main() {
  int i = along(), c = across();
${L.join('\n')}
}
`;
}
const FUSE = 4;

const OUT = `${COMMON}
uniform sampler2D tSrc;
uniform sampler2D tPrev;
uniform float amount;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 src = texelFetch(tSrc, t, 0);
  int from = int(texelFetch(tPrev, t, 0).r + 0.5);
  // a half-finished sort (progress < 1) can bring padding into view: keep the original there
  vec4 moved = from < len ? texelFetch(tSrc, texel(from, across()), 0) : src;
  outColor = mix(src, moved, amount);
}
`;

export interface PixelSortParams {
  axis: number;
  sortBy: number;
  reverse: boolean;
  lo: number;
  hi: number;
  invert: boolean;
  maxLen: number;
  randomness: number;
  progress: number;
  amount: number;
}

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

export class PixelSort {
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private mats: Record<'prep' | 'scan' | 'key' | 'out', THREE.RawShaderMaterial>;
  /** fused sort passes, by number of steps (1..FUSE) */
  private sorts: THREE.RawShaderMaterial[] = [];
  private dims = '';

  constructor() {
    const t = () =>
      new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.a = t();
    this.b = t();
    const base = () => ({ axis: { value: 0 }, len: { value: 1 } });
    const sample = () => ({
      tSrc: { value: null },
      tMask: { value: null },
      hasMask: { value: 0 },
      srcSize: { value: new THREE.Vector2(1, 1) },
      lo: { value: 0 },
      hi: { value: 1 },
      invert: { value: 0 },
      sortBy: { value: 0 },
      reverse: { value: 0 },
    });
    this.mats = {
      prep: fullscreenMaterial(PREP, { ...base(), ...sample(), maxLen: { value: 0 }, randomness: { value: 0 } }),
      scan: fullscreenMaterial(SCAN, { ...base(), tPrev: { value: null }, d: { value: 1 } }),
      key: fullscreenMaterial(KEY, { ...base(), ...sample(), tPrev: { value: null } }),
      out: fullscreenMaterial(OUT, { ...base(), tSrc: { value: null }, tPrev: { value: null }, amount: { value: 1 } }),
    };
    for (let m = 1; m <= FUSE; m++) this.sorts.push(fullscreenMaterial(fusedSort(m), { ...base(), tPrev: { value: null }, k: { value: 2 }, J: { value: 1 } }));
  }

  /** Bitonic steps for a run of len pixels (progress counts these). */
  static sortSteps(len: number): number {
    const n = Math.log2(nextPow2(len));
    return (n * (n + 1)) / 2;
  }

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, input: THREE.Texture, mask: THREE.Texture | null, size: [number, number], out: THREE.WebGLRenderTarget, p: PixelSortParams): void {
    const [w, h] = size;
    const axis = p.axis === 1 ? 1 : 0;
    const len = axis === 0 ? w : h;
    const P = nextPow2(len);
    const tw = axis === 0 ? P : w;
    const th = axis === 0 ? h : P;
    const dims = `${tw}x${th}`;
    if (dims !== this.dims) {
      this.a.setSize(tw, th);
      this.b.setSize(tw, th);
      this.dims = dims;
    }
    for (const m of [...Object.values(this.mats), ...this.sorts]) {
      m.uniforms.axis.value = axis;
      m.uniforms.len.value = len;
    }
    for (const m of [this.mats.prep, this.mats.key]) {
      const u = m.uniforms;
      u.tSrc.value = input;
      u.tMask.value = mask;
      u.hasMask.value = mask ? 1 : 0;
      (u.srcSize.value as THREE.Vector2).set(w, h);
      u.lo.value = Math.min(p.lo, p.hi);
      u.hi.value = Math.max(p.lo, p.hi);
      u.invert.value = p.invert ? 1 : 0;
      u.sortBy.value = p.sortBy;
      u.reverse.value = p.reverse ? 1 : 0;
    }
    const scale = (axis === 0 ? h : w) / 1080;
    this.mats.prep.uniforms.maxLen.value = p.maxLen * scale;
    this.mats.prep.uniforms.randomness.value = p.randomness;

    let src = this.a;
    let dst = this.b;
    const run = (m: THREE.RawShaderMaterial) => {
      if ('tPrev' in m.uniforms) m.uniforms.tPrev.value = src.texture;
      pass.render(renderer, m, dst);
      [src, dst] = [dst, src];
    };
    run(this.mats.prep);
    for (let d = 1; d < P; d *= 4) {
      this.mats.scan.uniforms.d.value = d;
      run(this.mats.scan);
    }
    run(this.mats.key);
    let budget = Math.round(Math.min(1, Math.max(0, p.progress)) * PixelSort.sortSteps(len));
    for (let k = 2; k <= P && budget > 0; k *= 2)
      for (let j = k >> 1; j > 0 && budget > 0; ) {
        // as many steps as fit: at most FUSE, down to j = 1, and no more than progress still allows
        const m = Math.min(FUSE, Math.log2(j) + 1, budget);
        const mat = this.sorts[m - 1];
        mat.uniforms.k.value = k;
        mat.uniforms.J.value = j;
        run(mat);
        j >>= m;
        budget -= m;
      }
    const o = this.mats.out.uniforms;
    o.tSrc.value = input;
    o.tPrev.value = src.texture;
    o.amount.value = p.amount;
    pass.render(renderer, this.mats.out, out);
  }

  dispose(): void {
    this.a.dispose();
    this.b.dispose();
    for (const m of [...Object.values(this.mats), ...this.sorts]) m.dispose();
  }
}
