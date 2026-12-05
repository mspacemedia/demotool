import { describe, expect, it } from 'vitest';
import type { Clip } from '../project';
import { clipTransition } from './composite';

describe('clip transitions', () => {
  const clip: Clip = {
    id: 'title', sceneId: 'title', start: 4, duration: 3, track: 1, blendMode: 'alpha',
    transition: { type: 'crossfade', duration: 2 },
    transitionOut: { type: 'wipe', duration: 2 },
  };

  it('uses clip placement for a transition regardless of the scene in-point', () => {
    const trimmed = { ...clip, offset: 30 };
    expect(clipTransition(trimmed, 4)).toEqual({ mix: 0, type: 'crossfade' });
    expect(clipTransition(trimmed, 5)).toEqual({ mix: 0.5, type: 'crossfade' });
    expect(clipTransition(trimmed, 6)).toEqual({ mix: 0.5, type: 'wipe' });
  });

  it('uses a full cut when there is no transition', () => {
    expect(clipTransition({ ...clip, transition: undefined, transitionOut: undefined }, 5)).toEqual({ mix: 1, type: 'cut' });
  });
});
