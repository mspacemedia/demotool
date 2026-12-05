const MOTION_PREFIX = 'motion:';
const clipName = (name: unknown, i: number) => typeof name === 'string' && name ? name : `clip ${i + 1}`;

export function modelClipNames(clips: readonly { name: string }[]): string[] {
  return clips.map(({ name }, i) => clipName(name, i));
}

/** Clip names keep their parameter paths when a file's clips are reordered. */
export function modelMotions(names: readonly unknown[]) {
  const occurrences = new Map<string, number>();
  return names.map((value, i) => {
    const name = clipName(value, i);
    const occurrence = (occurrences.get(name) ?? 0) + 1;
    occurrences.set(name, occurrence);
    // Escape the path separator and the escape character itself.
    const id = `${name.replaceAll('%', '%25').replaceAll('/', '%2F')}:${occurrence}`;
    return {
      label: occurrence === 1 ? name : `${name} (${occurrence})`,
      drive: `${MOTION_PREFIX}${id}:drive`,
      progress: `${MOTION_PREFIX}${id}:progress`,
    };
  });
}

export function isModelMotionParam(name: string): boolean {
  return name.startsWith(MOTION_PREFIX);
}
