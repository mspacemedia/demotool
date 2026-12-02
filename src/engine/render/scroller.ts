// Classic demoscene sine scroller: text rendered once into a strip texture (canvas 2D), scrolled and waved in a shader,
// composited over the input image. Every look/motion value is a param (animatable / modulatable).
import * as THREE from 'three';
import type { ParamValues } from '../project';
import { fullscreenMaterial, FullscreenPass, PingPong } from './passes';
import { cssFontFamily, DEFAULT_FONT } from './text';

const FONT_PX = 128;
const ROW_H = Math.round(FONT_PX * 1.4);
const SEG = 4096; // strip width; long texts wrap into several strips (rows) of the texture

const FRAG = `
uniform sampler2D tBg;
uniform bool useBg;
uniform sampler2D tText;
uniform vec2 uRes;
uniform vec2 uTex;       // texture size (px)
uniform float uTotalW;   // text length in text px
uniform float uK;        // screen px per text px
uniform float uH;        // row height in screen px
uniform float uScroll;   // screen px scrolled
uniform float uPeriod;   // loop period in text px
uniform bool uLoop;
uniform float uY;
uniform float uWaveAmp, uWaveFreq, uWavePhase;
uniform int uWaveShape;  // 0 sine columns, 1 bounce
uniform vec3 uTop, uBottom, uOutlineColor, uShadowColor;
uniform float uRainbow, uOutline, uShadow, uMirror, uMirrorOffset, uMirrorFade, uTime, uAlpha;
uniform int uPath;       // 0 line, 1 circle
uniform vec2 uCenter;    // circle centre (px)
uniform float uRadius, uArc, uArcAt, uSquash, uFadeIn, uFadeOut, uPathLen;
uniform bool uInward;

const float SEG = ${SEG.toFixed(1)};
const float ROW = ${ROW_H.toFixed(1)};

float waveAt(float x) {
  if (uWaveShape == 1) return uWaveAmp * uH * abs(sin(uWavePhase));
  return uWaveAmp * uH * sin(6.2831853 * uWaveFreq * x / uRes.x + uWavePhase);
}

// fade where the letters enter (at uPathLen) and where they leave (at 0)
float pathFade(float along) {
  float e = 1.0;
  if (uFadeIn > 0.0) e *= smoothstep(0.0, uFadeIn * uPathLen, uPathLen - along);
  if (uFadeOut > 0.0) e *= smoothstep(0.0, uFadeOut * uPathLen, along);
  return e;
}

// where a screen point is relative to the path: px along it (the text enters at uPathLen), px across it
// (up = the letters' up), and the fade at the ends. False = off the path.
bool pathCoord(vec2 p, out float along, out float across, out float edge) {
  if (uPath == 0) {
    along = p.x;
    across = p.y - uY * uRes.y;
    edge = pathFade(along);
    return true;
  }
  vec2 d = p - uCenter;
  d.y /= max(uSquash, 0.05);
  float r = length(d);
  float ang = atan(d.y, d.x);
  // outward text reads clockwise from the arc's left end; inward text reads anticlockwise
  float s = mod(uInward ? ang - (uArcAt - 0.5 * uArc) : (uArcAt + 0.5 * uArc) - ang, 6.2831853);
  if (s > uArc) return false;
  along = s * uRadius;
  edge = pathFade(along);
  across = uInward ? uRadius - r : r - uRadius;
  return true;
}

// text coverage at a screen point; y01 = 0 bottom .. 1 top of the text row
float textAlpha(vec2 p, out float y01) {
  y01 = 0.0;
  float along, across, edge;
  if (!pathCoord(p, along, across, edge)) return 0.0;
  float X = (along - uPathLen + uScroll) / uK;
  if (uLoop && X >= 0.0) X = mod(X, uPeriod);
  if (X < 0.0 || X >= uTotalW) return 0.0;
  float Y = (across - waveAt(along)) / uH;
  if (abs(Y) > 0.5) return 0.0;
  y01 = Y + 0.5;
  float r = floor(X / SEG);
  vec2 uv = vec2((X - r * SEG) / uTex.x, 1.0 - (r * ROW + (0.5 - Y) * ROW) / uTex.y);
  return texture(tText, uv).a * edge;
}

vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }

void main() {
  vec2 p = gl_FragCoord.xy;
  vec3 col = useBg ? texture(tBg, p / uRes).rgb : vec3(0.0);
  float y01, tmp;
  float a = textAlpha(p, y01);
  vec3 tc = mix(uBottom, uTop, y01);
  if (uRainbow > 0.0) tc = mix(tc, hue(p.x / uRes.x + uTime * 0.25), uRainbow);

  if (uMirror > 0.0) {
    float yr = uY * uRes.y - uMirrorOffset * uH;  // the water line, below the text's centre line
    if (p.y < yr) {
      float my;
      float ma = textAlpha(vec2(p.x, 2.0 * yr - p.y), my);
      float fade = 1.0 - clamp((yr - p.y) / (uH * max(uMirrorFade, 0.01)), 0.0, 1.0);
      vec3 mc = mix(uBottom, uTop, my);
      if (uRainbow > 0.0) mc = mix(mc, hue(p.x / uRes.x + uTime * 0.25), uRainbow);
      col = mix(col, mc, ma * fade * uMirror * 0.6 * uAlpha);
    }
  }
  if (uShadow > 0.0) col = mix(col, uShadowColor, textAlpha(p + vec2(-1.0, 1.0) * uShadow * uH, tmp) * 0.7 * uAlpha);
  if (uOutline > 0.0) {
    float d = uOutline * uH, o = 0.0;
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.785398;
      o = max(o, textAlpha(p + vec2(cos(ang), sin(ang)) * d, tmp));
    }
    col = mix(col, uOutlineColor, o * uAlpha);
  }
  col = mix(col, tc, a * uAlpha);
  outColor = vec4(col, 1.0);
}
`;

const f1 = (p: ParamValues, k: string, d = 0) => p[k]?.[0] ?? d;
const v3 = (p: ParamValues, k: string, d: number[]) => (p[k] ?? d) as number[];

export class ScrollerRuntime {
  pp: PingPong;
  private material = fullscreenMaterial(FRAG, {
    tBg: { value: null },
    useBg: { value: false },
    tText: { value: null },
    uRes: { value: new THREE.Vector2() },
    uTex: { value: new THREE.Vector2(1, 1) },
    uTotalW: { value: 0 },
    uK: { value: 1 },
    uH: { value: 1 },
    uScroll: { value: 0 },
    uPeriod: { value: 1 },
    uLoop: { value: true },
    uY: { value: 0.5 },
    uWaveAmp: { value: 0 },
    uWaveFreq: { value: 1 },
    uWavePhase: { value: 0 },
    uWaveShape: { value: 0 },
    uTop: { value: new THREE.Vector3() },
    uBottom: { value: new THREE.Vector3() },
    uOutlineColor: { value: new THREE.Vector3() },
    uShadowColor: { value: new THREE.Vector3() },
    uRainbow: { value: 0 },
    uOutline: { value: 0 },
    uShadow: { value: 0 },
    uMirror: { value: 0 },
    uMirrorOffset: { value: 0.62 },
    uMirrorFade: { value: 1.2 },
    uTime: { value: 0 },
    uAlpha: { value: 1 },
    uPath: { value: 0 },
    uCenter: { value: new THREE.Vector2() },
    uRadius: { value: 1 },
    uArc: { value: Math.PI * 2 },
    uArcAt: { value: Math.PI / 2 },
    uSquash: { value: 1 },
    uFadeIn: { value: 0 },
    uFadeOut: { value: 0 },
    uPathLen: { value: 1 },
    uInward: { value: false },
  });

  private texture: THREE.CanvasTexture | null = null;
  private key = '';
  private totalW = 0;
  /** reset when a font finishes loading so the text is re-rendered with it */
  invalidate = () => (this.key = '');

  constructor(w: number, h: number) {
    this.pp = new PingPong(w, h);
  }

  private build(text: string, fontKey: string): void {
    const family = cssFontFamily(fontKey) ?? cssFontFamily(DEFAULT_FONT);
    const key = `${text}|${family ?? 'fallback'}`;
    if (key === this.key) return;
    this.key = key;
    const font = `${FONT_PX}px ${family ? `"${family}"` : 'sans-serif'}`;
    const measure = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')).getContext('2d') as CanvasRenderingContext2D;
    measure.font = font;
    const line = text.replace(/\s*\n\s*/g, '   ');
    this.totalW = Math.max(1, Math.ceil(measure.measureText(line).width) + FONT_PX);
    const rows = Math.max(1, Math.ceil(this.totalW / SEG));
    const w = Math.min(SEG, this.totalW);
    const h = rows * ROW_H;
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = cv.getContext('2d') as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, w, h);
    ctx.font = font;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    for (let r = 0; r < rows; r++) {
      // each strip shows the slice [r*SEG, (r+1)*SEG) of the single text line
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, r * ROW_H, w, ROW_H);
      ctx.clip();
      ctx.fillText(line, -r * SEG, r * ROW_H + ROW_H / 2);
      ctx.restore();
    }
    this.texture?.dispose();

    this.texture = new THREE.CanvasTexture(cv as HTMLCanvasElement);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    const u = this.material.uniforms;
    u.tText.value = this.texture;
    (u.uTex.value as THREE.Vector2).set(w, h);
    u.uTotalW.value = this.totalW;
  }

  render(renderer: THREE.WebGLRenderer, pass: FullscreenPass, bg: THREE.Texture | null, size: [number, number], p: ParamValues, data: Record<string, unknown>, local: number): THREE.Texture {
    const text = typeof data.text === 'string' && data.text.length ? data.text : 'HELLO SCENE!';
    this.build(text, typeof data.fontAssetId === 'string' ? data.fontAssetId : DEFAULT_FONT);
    const [w, h] = size;
    const u = this.material.uniforms;
    const H = Math.max(1, f1(p, 'size', 0.14) * h);
    const k = H / ROW_H;
    const t = Math.max(0, local - f1(p, 'delay'));
    u.tBg.value = bg;
    u.useBg.value = !!bg;
    (u.uRes.value as THREE.Vector2).set(w, h);
    u.uK.value = k;
    u.uH.value = H;
    u.uScroll.value = t * f1(p, 'speed', 0.3) * w;
    u.uLoop.value = f1(p, 'loop', 1) >= 0.5;
    u.uPeriod.value = this.totalW + (f1(p, 'gap', 0.5) * w) / k;
    const circle = Math.round(f1(p, 'path')) === 1;
    const DEG = Math.PI / 180;
    const R = Math.max(1, f1(p, 'radius', 0.3) * h);
    const arc = Math.min(Math.PI * 2, Math.max(1 * DEG, f1(p, 'arc', 360) * DEG));
    u.uPath.value = circle ? 1 : 0;
    const c = p.center ?? [0.5, 0.5];
    (u.uCenter.value as THREE.Vector2).set(c[0] * w, c[1] * h);
    u.uRadius.value = R;
    u.uArc.value = arc;
    u.uArcAt.value = f1(p, 'arcAt', 90) * DEG;
    u.uSquash.value = f1(p, 'squash', 1);
    // the text enters at the far end of the path when scrolling forwards, at the near end when scrolling back
    const back = f1(p, 'speed', 0.3) < 0;
    u.uFadeIn.value = f1(p, back ? 'fadeOut' : 'fadeIn');
    u.uFadeOut.value = f1(p, back ? 'fadeIn' : 'fadeOut');
    u.uInward.value = Math.round(f1(p, 'facing')) === 1;
    u.uPathLen.value = circle ? arc * R : w;
    if (circle && arc >= Math.PI * 2 - 1e-3 && u.uLoop.value) {
      // a full ring has no ends: stretch the gap so a whole number of repeats fits round it, so there's no seam
      const ring = arc * R;
      const n = Math.floor(ring / (u.uPeriod.value * k));
      if (n >= 1) {
        u.uPeriod.value = ring / n / k;
        u.uFadeIn.value = u.uFadeOut.value = 0; // no ends to fade
      }
    }
    u.uY.value = f1(p, 'y', 0.5);
    u.uWaveAmp.value = f1(p, 'waveAmp', 0.6);
    u.uWaveFreq.value = f1(p, 'waveFreq', 1.5);
    u.uWavePhase.value = local * f1(p, 'waveSpeed', 3);
    u.uWaveShape.value = Math.round(f1(p, 'waveShape'));
    (u.uTop.value as THREE.Vector3).fromArray(v3(p, 'colorTop', [1, 1, 1]));
    (u.uBottom.value as THREE.Vector3).fromArray(v3(p, 'colorBottom', [1, 0.5, 0.1]));
    (u.uOutlineColor.value as THREE.Vector3).fromArray(v3(p, 'outlineColor', [0, 0, 0]));
    (u.uShadowColor.value as THREE.Vector3).fromArray(v3(p, 'shadowColor', [0, 0, 0]));
    u.uRainbow.value = f1(p, 'rainbow');
    u.uOutline.value = f1(p, 'outline', 0.03);
    u.uShadow.value = f1(p, 'shadow', 0.06);
    u.uMirror.value = circle ? 0 : f1(p, 'mirror'); // the water reflection belongs to the line
    u.uMirrorOffset.value = f1(p, 'mirrorOffset', 0.62);
    u.uMirrorFade.value = f1(p, 'mirrorFade', 1.2);
    u.uTime.value = local;
    u.uAlpha.value = f1(p, 'opacity', 1);
    pass.render(renderer, this.material, this.pp.write);
    this.pp.swap();
    return this.pp.read.texture;
  }

  setSize(w: number, h: number): void {
    this.pp.setSize(w, h);
  }

  dispose(): void {
    this.pp.dispose();
    this.material.dispose();
    this.texture?.dispose();

  }
}
