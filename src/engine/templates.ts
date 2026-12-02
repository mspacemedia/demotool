import { presetByKey } from './shaderLibrary';
import { masterAudioNode, masterVideoNode, newId, SCHEMA_VERSION, type Project, type Scene } from './project';
import { syncShaderParams } from './graph/graph';

export { FEEDBACK_SHADER, TUNNEL_SHADER } from './defaultShaders';
import { FEEDBACK_SHADER, TUNNEL_SHADER } from './defaultShaders';

function shaderScene(name: string, code: string): Scene {
  const shaderId = newId('node');
  const outId = newId('node');
  return {
    id: newId('scene'),
    name,
    graph: {
      nodes: [
        { id: shaderId, type: 'shader', name, params: syncShaderParams(code, {}), data: { code } },
        { id: outId, type: 'output', params: {}, data: {} },
      ],
      edges: [{ id: newId('edge'), from: shaderId, fromPort: 'image', to: outId, toPort: 'image' }],
    },
  };
}

export function defaultProject(): Project {
  const tunnel = shaderScene('Tunnel', TUNNEL_SHADER);
  const plasma = shaderScene('Plasma', FEEDBACK_SHADER);
  return {
    version: SCHEMA_VERSION,
    meta: { title: 'Untitled production', author: '' },
    bpm: 120,
    beatOffset: 0,
    beatsPerBar: 4,
    duration: 32,
    assets: [],
    audioClips: [],
    scenes: [tunnel, plasma],
    master: [masterAudioNode(), masterVideoNode()],
    timeline: {
      clips: [
        { id: newId('clip'), sceneId: tunnel.id, start: 0, duration: 16, track: 0 },
        { id: newId('clip'), sceneId: plasma.id, start: 15, duration: 17, track: 1, transition: { type: 'crossfade', duration: 1 } },
      ],
    },
    automation: {},
  };
}

export function newShaderScene(name: string, presetKey?: string, code?: string): Scene {
  if (code !== undefined) return shaderScene(name, code);
  const preset = presetKey ? presetByKey(presetKey) : undefined;
  if (preset) {
    const scene = shaderScene(name, preset.code);
    if (preset.channels) scene.graph.nodes[0].data.channels = preset.channels;
    return scene;
  }
  return shaderScene(name, `#include "common"

[expose, range(0, 4), default(1)]
uniform float speed;

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / uResolution;
  vec3 col = 0.5 + 0.5 * cos(uTime * speed + uv.xyx + vec3(0, 2, 4));
  fragColor = vec4(col, 1.0);
}
`);
}
