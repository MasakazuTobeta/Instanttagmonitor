import { familyLabel } from '../lib/triOrbPreferences';
import { DetectionResult } from '../types/detection';

export function primaryTriOrb(detections: DetectionResult[]) {
  return detections.find(detection => detection.position) ??
    detections.find(detection => detection.tagType === 'TriOrb');
}

export function TriOrbPosition({ detection, details = false }: {
  detection: DetectionResult;
  details?: boolean;
}) {
  const { position } = detection;
  if (!position) {
    return <p className="text-xs text-amber-100">{familyLabel(detection.family)} · ID {detection.id} · {detection.needsSize ? '寸法未登録' : '測位待ち'}</p>;
  }
  const { xMm, yMm, zMm, distanceMm, sideMm, refined, poseErrorPx } = position;
  return (
    <div className="space-y-1.5 text-xs tabular-nums text-white">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <strong className="text-amber-300">{familyLabel(detection.family)} · ID {detection.id}</strong>
        <span className="text-white/75">一辺 {sideMm} mm</span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className="font-semibold text-white/80">推定距離</span>
        <span className="text-xl font-bold">{Math.round(distanceMm)} mm</span>
      </div>
      <div className="grid grid-cols-3 gap-2 font-mono text-sm">
        <span>X {Math.round(xMm)}</span>
        <span>Y {Math.round(yMm)}</span>
        <span>Z {Math.round(zMm)}</span>
      </div>
      <div className="text-[11px] text-white/70">X 右 ・ Y 下 ・ Z 奥行き（mm）</div>
      {details && (
        <p className="text-white/70">
          {refined ? '内部交点で補正' : '外枠のみ'} ・ 再投影誤差 {poseErrorPx.toFixed(2)} px
        </p>
      )}
    </div>
  );
}
