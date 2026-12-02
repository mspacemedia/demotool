// What a shader node's iChannel0..3 sample when nothing is wired into that port in the graph.
import type { GraphNode } from './project';

export type TextureFilter = 'linear' | 'nearest' | 'mipmap';
export type TextureWrap = 'clamp' | 'repeat' | 'mirror';

export type ChannelBinding =
  | { kind: 'none' }
  /** this node's own previous output (feedback, like a Shadertoy buffer reading itself) */
  | { kind: 'prev' }
  /** the soundtrack as Shadertoy's 512x2 texture: row 0 spectrum, row 1 waveform */
  | { kind: 'audio' }
  | { kind: 'image'; assetId: string; filter?: TextureFilter; wrap?: TextureWrap }
  /** another scene's final output this frame */
  | { kind: 'scene'; sceneId: string };

export const NO_CHANNEL: ChannelBinding = { kind: 'none' };

export function channelBindings(node: GraphNode): ChannelBinding[] {
  const raw = Array.isArray(node.data.channels) ? (node.data.channels as ChannelBinding[]) : [];
  return [0, 1, 2, 3].map((i) => raw[i] ?? NO_CHANNEL);
}
