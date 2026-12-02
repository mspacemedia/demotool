// Import a Shadertoy shader with all its passes (Common, Buffer A-D, Image) from its JSON
// (the shadertoy.com API response, or the page's own export) into a scene:
//   - each Buffer becomes a Shader node, the Image pass a Shader node wired to Output
//   - a buffer reading another pass gets a wire into that iChannel; a buffer reading itself uses "Previous frame"
//   - Common code is put at the top of every pass
//   - music / mic become the music channel, textures become image assets (when they can be downloaded)
// Everything that can't be carried over is listed in `notes`.
import type { ChannelBinding, TextureFilter, TextureWrap } from './channels';
import { connect, makeNode, autoLayout } from './graph/ops';
import { newId, type Scene } from './project';
import { convertShader } from './shaders/convert';

export type PassKey = 'A' | 'B' | 'C' | 'D' | 'image';

/** What one iChannel of a pass reads. */
export type ImportChannel =
  | { kind: 'none' }
  | { kind: 'prev' }
  | { kind: 'audio' }
  | { kind: 'pass'; pass: PassKey }
  | { kind: 'texture'; src: string; filter: TextureFilter; wrap: TextureWrap };

export interface ImportPass {
  key: PassKey;
  label: string;
  code: string;
  channels: ImportChannel[];
}

export interface ImportPlan {
  name: string;
  author: string;
  id: string;
  common: string;
  passes: ImportPass[];
  notes: string[];
}

interface RawInput {
  id?: string | number;
  src?: string;
  filepath?: string;
  ctype?: string;
  type?: string;
  channel?: number;
  sampler?: { filter?: string; wrap?: string };
}
interface RawPass {
  inputs?: RawInput[];
  outputs?: { id?: string | number; channel?: number }[];
  code?: string;
  name?: string;
  type?: string;
}
interface RawShader {
  info?: { id?: string; name?: string; username?: string };
  renderpass?: RawPass[];
}

/** The shader object in any of the JSON shapes people have: API response, page export, or an array of them. */
function unwrap(json: unknown): RawShader | null {
  let j = json as Record<string, unknown> | unknown[] | null;
  if (Array.isArray(j)) j = (j[0] ?? null) as Record<string, unknown> | null;
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  if (o.Shader && typeof o.Shader === 'object') return o.Shader as RawShader;
  if (Array.isArray(o.renderpass)) return o as RawShader;
  return null;
}

/** Is this text a Shadertoy JSON export? */
export function isShadertoyJSON(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  try {
    return unwrap(JSON.parse(t)) !== null;
  } catch {
    return false;
  }
}

/** The error the API returned instead of a shader, if any. */
export function apiError(json: unknown): string | null {
  const e = (json as { Error?: unknown } | null)?.Error;
  return typeof e === 'string' ? e : null;
}

const LETTER_BY_FILE = /buffer0([0-3])/;
const LETTERS: PassKey[] = ['A', 'B', 'C', 'D'];
// the fixed output ids Shadertoy uses for Buffer A-D (new string ids and old numeric ones)
const KNOWN_BUFFER_IDS: Record<string, PassKey> = { '4dXGR8': 'A', XsXGR8: 'B', '4sXGR8': 'C', XdfGR8: 'D', '257': 'A', '258': 'B', '259': 'C', '260': 'D' };

export function parseShadertoy(text: string): ImportPlan {
  let json: unknown;
  try {
    json = JSON.parse(text.trim());
  } catch (e) {
    throw new Error(`That isn't valid JSON (${(e as Error).message}).`);
  }
  const err = apiError(json);
  if (err) throw new Error(`Shadertoy says: ${err}`);
  const sh = unwrap(json);
  if (!sh?.renderpass?.length) throw new Error('No shader passes found. Paste the whole JSON (it has a "renderpass" list).');

  const notes: string[] = [];
  const byOutput = new Map<string, PassKey>();
  const passes: ImportPass[] = [];
  let common = '';

  // which pass writes which output id
  for (const rp of sh.renderpass) {
    const type = (rp.type ?? '').toLowerCase();
    if (type !== 'buffer') continue;
    const fromName = /buffer\s*([a-d])/i.exec(rp.name ?? '')?.[1]?.toUpperCase() as PassKey | undefined;
    const outId = rp.outputs?.[0]?.id;
    const key = fromName ?? (outId !== undefined ? KNOWN_BUFFER_IDS[String(outId)] : undefined);
    if (key && outId !== undefined) byOutput.set(String(outId), key);
  }

  const channelOf = (inp: RawInput, self: PassKey, label: string): ImportChannel => {
    const ctype = (inp.ctype ?? inp.type ?? '').toLowerCase();
    const src = inp.src ?? inp.filepath ?? '';
    const ch = `${label} iChannel${inp.channel ?? 0}`;
    switch (ctype) {
      case 'buffer': {
        const key = byOutput.get(String(inp.id)) ?? KNOWN_BUFFER_IDS[String(inp.id)] ?? (LETTER_BY_FILE.exec(src) ? LETTERS[Number(LETTER_BY_FILE.exec(src)![1])] : undefined);
        if (!key) {
          notes.push(`${ch}: reads a buffer that isn't in the JSON; left empty.`);
          return { kind: 'none' };
        }
        const f = inp.sampler?.filter;
        const w = inp.sampler?.wrap;
        if ((f && f !== 'linear') || (w && w !== 'clamp'))
          notes.push(`${ch}: Shadertoy samples Buffer ${key} with ${f ?? 'linear'} filtering and ${w ?? 'clamp'} wrap; here buffers are always linear + clamp (texelFetch is unaffected).`);
        return key === self ? { kind: 'prev' } : { kind: 'pass', pass: key };
      }
      case 'texture':
        if (!src) return { kind: 'none' };
        return { kind: 'texture', src, filter: (['nearest', 'mipmap', 'linear'].includes(inp.sampler?.filter ?? '') ? inp.sampler!.filter : 'mipmap') as TextureFilter, wrap: inp.sampler?.wrap === 'clamp' ? 'clamp' : 'repeat' };
      case 'music':
      case 'musicstream':
      case 'mic':
        notes.push(`${ch}: ${ctype === 'mic' ? 'microphone' : 'music'} → the production's music (same 512×2 FFT/waveform texture).`);
        return { kind: 'audio' };
      case 'keyboard':
        notes.push(`${ch}: keyboard input isn't available; it reads black (no keys pressed).`);
        return { kind: 'none' };
      case 'webcam':
      case 'video':
        notes.push(`${ch}: ${ctype} isn't supported; pick an image for it in the Inspector if the shader needs one.`);
        return { kind: 'none' };
      case 'cubemap':
      case 'volume':
        notes.push(`${ch}: ${ctype} textures aren't supported; lookups into it will fail to compile or read black.`);
        return { kind: 'none' };
      default:
        if (ctype) notes.push(`${ch}: unknown input type "${ctype}"; left empty.`);
        return { kind: 'none' };
    }
  };

  for (const rp of sh.renderpass) {
    const type = (rp.type ?? '').toLowerCase();
    const code = rp.code ?? '';
    if (type === 'common') {
      common = code;
      continue;
    }
    if (type === 'sound') {
      notes.push('Sound pass skipped: music comes from the timeline.');
      continue;
    }
    if (type === 'cubemap') {
      notes.push('Cubemap pass (Cube A) skipped: not supported.');
      continue;
    }
    let key: PassKey;
    if (type === 'image') key = 'image';
    else if (type === 'buffer') {
      const outId = rp.outputs?.[0]?.id;
      const k = (outId !== undefined && byOutput.get(String(outId))) || (/buffer\s*([a-d])/i.exec(rp.name ?? '')?.[1]?.toUpperCase() as PassKey | undefined);
      if (!k) {
        notes.push(`Skipped a buffer pass that couldn't be identified (${rp.name ?? 'no name'}).`);
        continue;
      }
      key = k;
    } else {
      notes.push(`Skipped a "${rp.type}" pass.`);
      continue;
    }
    const label = key === 'image' ? 'Image' : `Buffer ${key}`;
    const channels: ImportChannel[] = [{ kind: 'none' }, { kind: 'none' }, { kind: 'none' }, { kind: 'none' }];
    for (const inp of rp.inputs ?? []) {
      const c = inp.channel ?? 0;
      if (c >= 0 && c < 4) channels[c] = channelOf(inp, key, label);
    }
    passes.push({ key, label, code, channels });
  }
  if (!passes.some((p) => p.key === 'image')) throw new Error('The JSON has no Image pass.');
  // Shadertoy runs Buffer A..D, then Image
  passes.sort((a, b) => order(a.key) - order(b.key));
  if (passes.length > 1) notes.unshift(`${passes.length} passes: ${passes.map((p) => p.label).join(', ')}. Buffers are Shader nodes wired into the channels that read them.`);
  if (common.trim()) notes.unshift('The Common code is copied to the top of every pass (edit it in each, or in one and copy across).');
  return { name: sh.info?.name || 'Shadertoy import', author: sh.info?.username ?? '', id: sh.info?.id ?? '', common, passes, notes };
}

const order = (k: PassKey) => (k === 'image' ? 9 : LETTERS.indexOf(k));

/** All texture files the plan needs (Shadertoy media paths like /media/a/xxx.png). */
export function textureSources(plan: ImportPlan): string[] {
  const set = new Set<string>();
  for (const p of plan.passes) for (const c of p.channels) if (c.kind === 'texture') set.add(c.src);
  return [...set];
}

/** The code a pass's Shader node gets: Common first, then the pass, converted like a paste. */
export function passCode(plan: ImportPlan, pass: ImportPass): string {
  const head = `// ${plan.name}${plan.author ? ` by ${plan.author}` : ''}${plan.id ? ` - https://www.shadertoy.com/view/${plan.id}` : ''} (${pass.label})\n`;
  const body = plan.common.trim() ? `// ---- Common ----\n${plan.common.trim()}\n// ---- ${pass.label} ----\n${pass.code}` : pass.code;
  return head + convertShader(body).code;
}

/**
 * Build the scene. `assets` maps texture src -> asset id for the textures that were downloaded;
 * the rest stay empty (listed in the returned notes).
 */
export function buildShadertoyScene(plan: ImportPlan, assets: Record<string, string> = {}): { scene: Scene; notes: string[] } {
  const notes: string[] = [];
  const scene: Scene = { id: newId('scene'), name: plan.name, graph: { nodes: [], edges: [] } };
  const ids = new Map<PassKey, string>();
  for (const pass of plan.passes) {
    const channels: ChannelBinding[] = pass.channels.map((c, i) => {
      if (c.kind === 'prev' || c.kind === 'audio') return { kind: c.kind };
      if (c.kind === 'texture') {
        const assetId = assets[c.src];
        if (assetId) return { kind: 'image', assetId, filter: c.filter, wrap: c.wrap };
        notes.push(`${pass.label} iChannel${i}: texture ${c.src.split('/').pop()} couldn't be downloaded. Import it (or any image) in Assets and pick it in the Inspector.`);
      }
      return { kind: 'none' };
    });
    const node = makeNode('shader', { name: pass.key === 'image' ? plan.name : `${pass.label}`, data: { code: passCode(plan, pass), channels } });
    scene.graph.nodes.push(node);
    ids.set(pass.key, node.id);
  }
  for (const pass of plan.passes)
    pass.channels.forEach((c, i) => {
      if (c.kind === 'pass') {
        const from = ids.get(c.pass);
        if (from) connect(scene, from, 'image', ids.get(pass.key)!, `iChannel${i}`);
        else notes.push(`${pass.label} iChannel${i}: Buffer ${c.pass} isn't in the JSON.`);
      }
    });
  const out = makeNode('output');
  scene.graph.nodes.push(out);
  connect(scene, ids.get('image')!, 'image', out.id, 'image');
  autoLayout(scene);
  return { scene, notes };
}

/** Shader id from a shadertoy.com URL or a bare id. */
export function shaderIdFrom(s: string): string | null {
  const t = s.trim();
  const m = /shadertoy\.com\/(?:view|embed)\/(\w+)/.exec(t);
  if (m) return m[1];
  return /^\w{6}$/.test(t) ? t : null;
}
