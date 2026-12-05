import { useEffect, useRef, useState } from 'react';
import { Engine } from '../../engine/engine';
import { NODE_TYPES } from '../../engine/graph/graph';
import type { GraphNode } from '../../engine/project';
import { canvas, engine, onOutputFrame } from '../runtime';
import { useEditor } from '../store/store';

const PREVIEW_INTERVAL_MS = 1000 / 30;

export function GraphPreview({ sceneId, node }: { sceneId: string; node?: GraphNode }) {
  const [mode, setMode] = useState<'output' | 'node'>('output');
  const [selection, setSelection] = useState<{ nodeId: string; port: string }>();
  const [status, setStatus] = useState('');
  const display = useRef<HTMLCanvasElement>(null);
  const preview = useRef<Engine | null>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const ports = Object.entries(node ? NODE_TYPES[node.type]?.outputs ?? {} : {})
    .filter(([, type]) => type === 'image')
    .map(([name]) => name);
  const port = node && selection?.nodeId === node.id && ports.includes(selection.port)
    ? selection.port : ports[0];
  const nodeId = node?.id;

  useEffect(() => () => {
    const isolated = preview.current;
    if (isolated) {
      isolated.dispose();
      isolated.renderer.forceContextLoss();
      preview.current = null;
      scratch.current = null;
    }
  }, []);

  useEffect(() => {
    const target = display.current!;
    const context = target.getContext('2d', { alpha: false });
    if (!context) {
      setStatus('Preview unavailable');
      return;
    }
    if (mode === 'node' && (!nodeId || !port)) {
      context.clearRect(0, 0, target.width, target.height);
      setStatus('Select a node with an image output.');
      return;
    }

    setStatus('');
    let previous = -Infinity;
    let failed = false;
    let shownStatus = '';
    return onOutputFrame((time) => {
      const now = performance.now();
      if (failed || now - previous < PREVIEW_INTERVAL_MS || !target.getClientRects().length) return;
      previous = now;
      const region = target.parentElement!;
      const pixelRatio = Math.min(window.devicePixelRatio, 1.5);
      const [mainWidth, mainHeight] = engine.size;
      const scale = Math.min(region.clientWidth * pixelRatio / mainWidth, region.clientHeight * pixelRatio / mainHeight);
      if (scale <= 0) return;
      const width = Math.max(1, Math.round(mainWidth * scale));
      const height = Math.max(1, Math.round(mainHeight * scale));
      let source = canvas;
      let hasImage = engine.lastFrame.sceneId !== null;

      try {
        if (mode === 'node' || engine.usesFreeView || engine.lastFrame.isolatedScene) {
          if (!preview.current) {
            scratch.current = document.createElement('canvas');
            preview.current = new Engine(scratch.current);
          }
          const isolated = preview.current;
          const [oldWidth, oldHeight] = isolated.size;
          if (width !== oldWidth || height !== oldHeight) isolated.setSize(width, height);
          isolated.syncPreviewInputs(engine);
          if (mode === 'node' && nodeId && port) {
            hasImage = isolated.renderNodeAt(time, sceneId, nodeId, port, useEditor.getState().selectedClipId);
          } else {
            hasImage = isolated.renderAt(time).sceneId !== null;
          }
          source = scratch.current!;
        }
        if (target.width !== width || target.height !== height) {
          target.width = width;
          target.height = height;
        }
        context.globalCompositeOperation = 'copy';
        context.drawImage(source, 0, 0, width, height);
        const nextStatus = hasImage ? '' : mode === 'node' ? 'No image from this node.' : 'No clip at the playhead.';
        if (nextStatus !== shownStatus) {
          shownStatus = nextStatus;
          setStatus(nextStatus);
        }
      } catch (error) {
        failed = true;
        context.clearRect(0, 0, target.width, target.height);
        setStatus('Preview unavailable');
        console.warn('Graph preview failed', error);
      }
    });
  }, [mode, nodeId, port, sceneId]);

  return (
    <section className="graph-preview" aria-label="Graph preview">
      <div className="graph-preview-controls" role="group" aria-label="Preview source">
        <button aria-pressed={mode === 'output'} onClick={() => setMode('output')}>Camera output</button>
        <button aria-pressed={mode === 'node'} onClick={() => setMode('node')}>Selected node</button>
      </div>
      {mode === 'node' && node && port && (
        <div className="graph-preview-node">
          <span title={node.name}>{node.name || NODE_TYPES[node.type]?.label}</span>
          {ports.length > 1 && (
            <select aria-label="Node output port" value={port} onChange={(event) => setSelection({ nodeId: node.id, port: event.currentTarget.value })}>
              {ports.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          )}
        </div>
      )}
      <div className="graph-preview-picture">
        <canvas ref={display} aria-label={mode === 'output' ? 'Camera output' : 'Selected node image'} />
        {status && <span className="graph-preview-status" role="status">{status}</span>}
      </div>
    </section>
  );
}
