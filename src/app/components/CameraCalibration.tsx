import { useEffect, useState } from 'react';
import { createCalibration } from '../lib/autoCalibration';
import type { CameraSource, DetectionResult } from '../types/detection';

interface Props {
  source: CameraSource;
  detections: DetectionResult[];
  onComplete: (fov: number) => void;
  onCancel: () => void;
}

function longestEdge(tag: DetectionResult) {
  return Math.max(...tag.corners.map(([x, y], i) => {
    const [u, v] = tag.corners[(i + 1) % 4];
    return Math.hypot(x - u, y - v);
  }));
}

export function CameraCalibration({ source, detections, onComplete, onCancel }: Props) {
  const [session] = useState(createCalibration);
  const [progress, setProgress] = useState(() => session.observe(null, source.width, source.height));

  useEffect(() => {
    let corners = null;
    let largest = 0;
    for (const tag of detections) {
      if (tag.tagType !== 'TriOrb') continue;
      const edge = longestEdge(tag);
      if (edge > largest) {
        corners = tag.corners;
        largest = edge;
      }
    }
    const result = session.observe(corners, source.width, source.height);
    if (result.fovDeg !== null) {
      onComplete(result.fovDeg);
      return;
    }
    setProgress(result);
  }, [session, source, detections, onComplete]);

  return (
    <>
      <div className="pointer-events-none absolute inset-x-4 top-[calc(env(safe-area-inset-top)+1rem)] z-20 mx-auto max-w-sm rounded-2xl border border-amber-300/40 bg-neutral-950/85 p-4 text-white backdrop-blur">
        <div className="flex items-center justify-between text-sm font-semibold">
          <span>TriOrb 512 · 自動校正</span>
          <span className="tabular-nums text-amber-300">{progress.count} / {progress.required} 視点</span>
        </div>
        <progress className="my-2 block h-1.5 w-full accent-amber-300" max={progress.required} value={progress.count} />
        <p className="text-sm leading-5" role="status">{progress.hint}</p>
      </div>
      <div className="absolute inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-20 flex justify-center">
        <button type="button" className="rounded-full bg-neutral-950/90 px-6 py-3 font-semibold text-white ring-1 ring-white/30"
          onClick={onCancel}>校正を中止</button>
      </div>
    </>
  );
}
