import { useState } from 'react';
import { DetectionResult, DetectionSettings } from '../types/detection';
import { primaryTriOrb } from './TriOrbPosition';

type Props = {
  settings: DetectionSettings;
  detections: DetectionResult[];
  onChange: (settings: DetectionSettings) => void;
};

export function TriOrbSettings({ settings, detections, onChange }: Props) {
  const { triorb } = settings;
  const [size, setSize] = useState(String(triorb.sideMm));
  const [angle, setAngle] = useState(String(triorb.fovDeg));
  const [depth, setDepth] = useState('');
  const target = primaryTriOrb(detections);
  const position = target?.position;
  const validSize = Number(size) >= 1 && Number(size) <= 10000;
  const validAngle = Number(angle) >= 10 && Number(angle) <= 150;
  const applied = Number(size) === triorb.sideMm && Number(angle) === triorb.fovDeg;
  const canApply = validSize && validAngle;
  const inputClass = 'w-24 rounded-lg border border-white/20 bg-neutral-950 px-2 py-2 text-right text-base text-white';
  const buttonClass = 'rounded-xl bg-amber-300 px-3 py-2 font-semibold text-neutral-950 disabled:opacity-40';

  const update = (patch: Partial<typeof triorb>) =>
    onChange({ ...settings, triorb: { ...triorb, ...patch } });

  // For a fronto-parallel square, depth scales linearly with the focal length.
  const measuredAngle = position && Number(depth) > 0
    ? 360 / Math.PI * Math.atan(Math.tan(triorb.fovDeg * Math.PI / 360) * position.zMm / Number(depth))
    : 0;
  const canCalibrate = measuredAngle >= 10 && measuredAngle <= 150 && applied;

  return (
    <section className="space-y-3 rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] p-4 text-sm text-white">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-amber-300">TriOrb 512 測位</h3>
        <button type="button" className={buttonClass}
          onClick={() => onChange({ ...settings, families: ['TriOrb512'] })}>
          TriOrbのみ
        </button>
      </div>
      <p className="text-xs leading-5 text-white/80">
        {settings.families === 'all' || settings.families.includes('TriOrb512') ? '検出対象です。' : '検出対象から外れています。'}
        カメラから見たタグ中心の位置を推定します。
      </p>
      <a className="block text-amber-200 underline underline-offset-4" href={import.meta.env.BASE_URL + 'TriOrb-512-A4.pdf'}
        target="_blank" rel="noreferrer">A4テスト用紙を開く（原寸印刷）</a>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4 accent-amber-300" checked={triorb.useSheetSizes}
          onChange={event => update({ useSheetSizes: event.target.checked })} />
        <span>A4用紙の3枚は実寸を自動選択
          <span className="mt-1 block text-xs text-white/70">ID 16・256・511 は順に 120・64・48 mm</span>
        </span>
      </label>
      <label className="flex items-center justify-between gap-2">
        {triorb.useSheetSizes ? '他のIDの一辺（mm）' : '黒枠の一辺（mm）'}
        <input type="number" inputMode="decimal" min="1" max="10000" step="any"
          className={inputClass} value={size} onChange={event => setSize(event.target.value)} />
      </label>
      <label className="flex items-center justify-between gap-2">
        長辺方向の画角（°）
        <input type="number" inputMode="decimal" min="10" max="150" step="any"
          className={inputClass} value={angle} onChange={event => setAngle(event.target.value)} />
      </label>
      {!canApply && <p role="alert" className="text-amber-200">一辺は1〜10000 mm、画角は10〜150°で指定してください。</p>}
      <p className="text-xs leading-5 text-white/70">初期画角は仮の65°です。画角は撮影モードごとに調整できます。</p>
      <button className={buttonClass + ' w-full'} disabled={!canApply || applied} type="button"
        onClick={() => update({ sideMm: Number(size), fovDeg: Number(angle) })}>
        {applied ? '寸法・画角は適用済み' : '寸法・画角を適用'}
      </button>
      <details>
        <summary className="cursor-pointer py-1 font-semibold">既知の距離で画角を合わせる</summary>
        <p className="my-2 text-xs leading-5 text-white/75">
          寸法を適用し、検出中のタグを正面から中央に映します。レンズから紙面までの垂直距離を入力してください。
        </p>
        <label className="flex items-center justify-between gap-2">
          実測距離（mm）
          <input type="number" min="1" step="any" inputMode="decimal" value={depth}
            className={inputClass} onChange={event => setDepth(event.target.value)} />
        </label>
        <button type="button" className={buttonClass + ' mt-2 w-full'} disabled={!canCalibrate}
          onClick={() => {
            const fovDeg = Number(measuredAngle.toFixed(2));
            setAngle(String(fovDeg));
            update({ fovDeg });
          }}>
          {target && position ? `ID ${target.id} で画角を調整` : 'TriOrbの検出待ち'}
        </button>
      </details>
    </section>
  );
}
