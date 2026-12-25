import { useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { arcSvg } from '../lib/triOrbArc';
import { arcFamilies, familyLabel, isTagId, sizeKey, validFov, validSize } from '../lib/triOrbPreferences';
import { TRIORB_FAMILIES, type DetectionResult, type DetectionSettings } from '../types/detection';
import { primaryTriOrb } from './TriOrbPosition';

type Props = {
  settings: DetectionSettings;
  detections: DetectionResult[];
  onChange: (settings: DetectionSettings) => void;
  onStartCalibration?: () => void;
};

const field = 'mt-1 block w-full min-w-0 rounded-lg border border-white/20 bg-neutral-950 px-2 py-2 text-base text-white';
const action = 'flex items-center justify-center gap-1 rounded-xl bg-amber-300 px-3 py-2.5 font-semibold text-neutral-950 disabled:opacity-40';

export function TriOrbSettings({ settings, detections, onChange, onStartCalibration }: Props) {
  const { triorb } = settings;
  const target = primaryTriOrb(detections);
  const missing = detections.find(tag => tag.needsSize);
  const [family, setFamily] = useState(() => missing?.family ?? target?.family ??
    TRIORB_FAMILIES.find(name => settings.families === 'all' || settings.families.includes(name)) ?? 'TriOrb512');
  const [id, setId] = useState(() => String(missing?.id ?? ''));
  const [size, setSize] = useState('');
  const [feedback, setFeedback] = useState('');
  const [angle, setAngle] = useState(String(triorb.fovDeg));
  const [depth, setDepth] = useState('');
  const [fallback, setFallback] = useState(String(triorb.sideMm ?? ''));
  const limit = arcFamilies[family].count - 1;
  const idValid = /^\d+$/.test(id) && isTagId(Number(id), family);
  const key = sizeKey(family, Number(id));
  const existing = idValid && triorb.sizesMm[key] !== undefined;
  const entries = useMemo(() => Object.entries(triorb.sizesMm).flatMap(([key, mm]) => {
    const tag = key.split(':').at(-1)!;
    if (sizeKey(family, tag) !== key) return [];
    const svg = arcSvg(Number(tag), mm, family);
    return [{ tag, mm, image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }];
  }), [triorb.sizesMm, family]);

  // Camera metadata and its saved field of view can arrive while settings are open.
  useEffect(() => setAngle(String(triorb.fovDeg)), [triorb.fovDeg]);

  function update(patch: Partial<typeof triorb>) {
    onChange({ ...settings, triorb: { ...triorb, ...patch } });
  }

  function remove(tag: number) {
    const sizesMm = { ...triorb.sizesMm };
    delete sizesMm[sizeKey(family, tag)];
    setFeedback(`ID ${tag} を削除しました`);
    update({ sizesMm });
    if (Number(id) === tag) {
      setId('');
      setSize('');
    }
  }

  const measuredAngle = target?.position && Number(depth) > 0
    ? 360 / Math.PI * Math.atan(Math.tan(triorb.fovDeg * Math.PI / 360) * target.position.zMm / Number(depth))
    : 0;

  return (
    <section className="space-y-3 rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] p-3 text-sm text-white">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-amber-300 max-[360px]:text-sm">TriOrb Arc</h3>
        <button type="button" className="shrink-0 rounded-lg border border-white/20 px-3 py-2 text-xs max-[360px]:px-2"
          onClick={() => onChange({ ...settings, families: [...TRIORB_FAMILIES] })}>TriOrbのみ</button>
      </div>
      <label className="block text-xs">登録・印刷するファミリー
        <select className={field} value={family} onChange={event => {
          setFamily(event.target.value);
          setFeedback('');
          setId('');
          setSize('');
        }}>
          {Object.entries(arcFamilies).map(([name, { count }]) => (
            <option key={name} value={name}>{familyLabel(name)} ({count})</option>
          ))}
        </select>
      </label>
      <form className="grid grid-cols-[1fr_1.1fr_auto] max-[400px]:grid-cols-2 items-end gap-2"
        onSubmit={event => {
          event.preventDefault();
          if (!idValid || !validSize(Number(size))) return;
          update({ sizesMm: { ...triorb.sizesMm, [key]: Number(size) } });
          setFeedback(`ID ${Number(id)} ・ ${Number(size)} mm を${existing ? '更新' : '追加'}しました`);
          setId('');
          setSize('');
        }}>
        <label className="min-w-0 text-xs">タグID
          <input type="text" inputMode="numeric" placeholder={`0〜${limit}`} className={field}
            value={id} onChange={event => setId(event.target.value)} />
        </label>
        <label className="min-w-0 text-xs">黒枠の一辺 (mm)
          <input type="number" inputMode="decimal" min="1" max="10000" step="any" placeholder="80"
            className={field} value={size} onChange={event => setSize(event.target.value)} />
        </label>
        <button type="submit" className={action + ' max-[400px]:col-span-2'} disabled={!idValid || !validSize(Number(size))}>
          {existing ? '更新' : <><Plus className="size-4" />追加</>}
        </button>
      </form>
      {feedback && !id && !size && <p role="status" className="text-xs text-amber-200">{feedback}</p>}
      {((id && !idValid) || (size && !validSize(Number(size)))) && (
        <p role="alert" className="text-xs text-amber-200">IDは0〜{limit}の整数、一辺は1〜10000 mmで指定してください。</p>
      )}
      {entries.length > 0 ? (
        <ul aria-label="登録済みのタグ" className="max-h-40 divide-y divide-white/10 overflow-y-auto rounded-lg bg-black/20 pl-2 tabular-nums">
          {entries.map(({ tag, mm, image }) => (
            <li key={tag} className="flex items-center gap-1">
              <button type="button" aria-label={`ID ${tag} を編集`} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left text-xs"
                onClick={() => { setId(tag); setSize(String(mm)); }}>
                <img src={image} alt="" loading="lazy" className="size-9 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-amber-200">ID {tag}</span>
                  <span className="block break-words">{mm} mm</span>
                </span>
                <Pencil className="size-4 shrink-0 text-white/60 max-[360px]:hidden" />
              </button>
              <a href={image} download={`${familyLabel(family)}-${tag.padStart(3, '0')}-${mm}mm.svg`}
                aria-label={`ID ${tag} のSVGを保存`}
                className="flex items-center gap-1 px-2 py-3 text-xs text-amber-200">
                <Download className="size-4 max-[360px]:hidden" />SVG
              </a>
              <button type="button" aria-label={`ID ${tag} を削除`} className="p-2.5 text-white/70"
                onClick={() => remove(Number(tag))}><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-amber-100">測位に使うタグを登録してください。</p>}
      <a className="block text-xs text-amber-200 underline underline-offset-4" href={import.meta.env.BASE_URL + 'TriOrb-512-A4.pdf?v=arc'}
        target="_blank" rel="noreferrer">6×6 Arc A4テスト用紙（原寸印刷）</a>
      <div className="space-y-2 border-t border-white/15 pt-3">
        <div className="flex items-center justify-between">
          <h4 className="font-semibold">カメラの画角</h4>
          <span className="font-mono text-amber-200">{triorb.fovDeg}°</span>
        </div>
        <p className="text-xs leading-5 text-white/75">タグを大きく映し、上下左右から斜めに撮影します。距離の入力は不要です。初期値は65°です。</p>
        <button type="button" className={action + ' w-full'}
          disabled={!onStartCalibration}
          onClick={onStartCalibration}>自動校正を開始</button>
      </div>
      <details>
        <summary className="cursor-pointer py-1 text-xs text-white/80">共通寸法・画角の手動設定</summary>
        <div className="mt-2 space-y-3 text-xs">
          <label className="block">未登録IDの一辺（mm、空欄でID検出のみ）
            <input type="number" inputMode="decimal" min="1" max="10000" step="any"
              className={field} value={fallback} onChange={event => setFallback(event.target.value)} />
          </label>
          <label className="block">長辺方向の画角（°）
            <input type="number" inputMode="decimal" min="10" max="150" step="any"
              className={field} value={angle} onChange={event => setAngle(event.target.value)} />
          </label>
          <button className={action + ' w-full'} type="button"
            disabled={!validFov(Number(angle)) || (!!fallback && !validSize(Number(fallback)))}
            onClick={() => update({ sideMm: fallback ? Number(fallback) : null, fovDeg: Number(angle) })}>
            寸法・画角を適用
          </button>
          <label className="block">正面のタグまでの実測距離（mm、任意）
            <input type="number" inputMode="decimal" min="1" step="any" className={field}
              value={depth} onChange={event => setDepth(event.target.value)} />
          </label>
          <button type="button" className={action + ' w-full'}
            disabled={!validFov(measuredAngle) || Number(angle) !== triorb.fovDeg}
            onClick={() => {
              const fovDeg = Number(measuredAngle.toFixed(2));
              setAngle(String(fovDeg));
              update({ fovDeg });
            }}>
            {target?.position ? `${familyLabel(target.family)} ID ${target.id} で画角を調整` : 'TriOrbの検出待ち'}
          </button>
        </div>
      </details>
    </section>
  );
}
