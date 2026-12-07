// Describes one animatable parameter: enough for the editor to build a control and keyframe it.
// Shader uniforms produce these from `[expose, ...]` attributes; built-in node types declare them in code.

export type ParamType = 'float' | 'int' | 'vec2' | 'vec3' | 'vec4';
export const PARAM_SIZES: Record<ParamType, number> = { float: 1, int: 1, vec2: 2, vec3: 3, vec4: 4 };

export interface ParamSpec {
  name: string;
  type: ParamType;
  size: number;
  default: number[];
  min?: number;
  max?: number;
  step?: number;
  color?: boolean;
  toggle?: boolean;
  options?: string[];
  label?: string;
  header?: string;
  tooltip?: string;
  /** shown with a log-scale slider (e.g. filter frequencies) */
  log?: boolean;
  unit?: string;
  /** a moment in the scene's own seconds: its slider spans the scene's clip on the Timeline */
  sceneTime?: boolean;
  /** a length in seconds that runs from another param's time (the Timeline shows it as a span from there) */
  timeFrom?: string;
  /** a vec2 point of a tone curve: consecutive points with the same name are drawn as one curve widget */
  curve?: string;
}

/** Shorthand for declaring built-in node params. */
export function param(name: string, type: ParamType, def: number | number[], extra: Partial<ParamSpec> = {}): ParamSpec {
  const size = PARAM_SIZES[type];
  const d = Array.isArray(def) ? def : new Array(size).fill(def);
  return { name, type, size, default: d, ...extra };
}
