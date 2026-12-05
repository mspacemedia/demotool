import { useTime } from './hooks';
import { keyframeNeighbors, seekKeyframe } from './keyTime';
import { useEditor } from './store/store';

export function KeyframeButtons({ paths }: { paths?: readonly string[] }) {
  const time = useTime(20);
  // Updates while paused too, when the selection or its keys change.
  useEditor((s) => s.project);
  useEditor((s) => s.selectedSceneId);
  useEditor((s) => s.selectedNodeId);
  useEditor((s) => s.selectedClipId);
  const { previous, next } = keyframeNeighbors(time, paths);
  return (
    <div className="keyframe-buttons" role="group" aria-label="Keyframe navigation">
      <button type="button" title="Previous keyframe ([)" aria-label="Previous keyframe" disabled={previous === null} onClick={() => seekKeyframe('previous', paths)}>‹◇</button>
      <button type="button" title="Next keyframe (])" aria-label="Next keyframe" disabled={next === null} onClick={() => seekKeyframe('next', paths)}>◇›</button>
    </div>
  );
}
