import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CameraCalibration } from './components/CameraCalibration';
import { createPreferences } from './lib/triOrbPreferences';
import { CameraView } from './components/CameraView';
import { DetectionInfo } from './components/DetectionInfo';
import { ControlPanel } from './components/ControlPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { useInstallPrompt } from './lib/useInstallPrompt';
import {
  TRIORB_FAMILIES,
  CameraSource,
  CameraStatus,
  DetectionResult,
  DetectionSettings,
  DetectorBackend,
  PerformanceProfile,
} from './types/detection';

const DEFAULT_FOV_DEG = 65;

export default function App() {
  const installPrompt = useInstallPrompt();
  const [isDetecting, setIsDetecting] = useState(false);
  const [detections, setDetections] = useState<DetectionResult[]>([]);
  const [detectorBackend, setDetectorBackend] = useState<DetectorBackend>('unavailable');
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('requesting');
  const [cameraMessage, setCameraMessage] = useState<string | undefined>();
  const [preferences] = useState(createPreferences);
  const [source, setSource] = useState<CameraSource | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState<DetectionSettings>(() => ({
    families: 'all',
    performanceProfile: 'balanced',
    triorb: { ...preferences.sizes(), fovDeg: DEFAULT_FOV_DEG },
  }));
  const cameraSettings = useMemo<DetectionSettings>(() => calibrating
    ? { ...settings, families: [...TRIORB_FAMILIES], triorb: { ...settings.triorb, calibrating: true } }
    : settings, [settings, calibrating]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const reportSource = useCallback((next: CameraSource) => {
    setSource(next);
    const fovDeg = preferences.fov(next.key) ?? DEFAULT_FOV_DEG;
    setSettings(prev => ({ ...prev, triorb: { ...prev.triorb, fovDeg } }));
    setDetections([]);
  }, [preferences]);

  const completeCalibration = useCallback((angle: number) => {
    if (!source) return;
    const fovDeg = Number(angle.toFixed(2));
    const persisted = preferences.saveFov(source.key, fovDeg);
    setSettings(prev => ({
      ...prev,
      families: prev.families === 'all' || prev.families.some(family => family.startsWith('TriOrb'))
        ? prev.families : [...prev.families, ...TRIORB_FAMILIES],
      triorb: { ...prev.triorb, fovDeg },
    }));
    setCalibrating(false);
    setIsDetecting(true);
    setNotice(`校正完了 ・ 画角 ${fovDeg}°${persisted ? '' : '（今回のみ）'}`);
  }, [preferences, source]);

  const normalProfile = useRef<Exclude<PerformanceProfile, 'full'>>('balanced');

  const handleToggleDetection = () => {
    if (cameraStatus !== 'ready') {
      return;
    }

    setIsDetecting(prev => !prev);
  };

  const handleDetectionUpdate = (results: DetectionResult[], backend: DetectorBackend) => {
    setDetections(results);
    setDetectorBackend(backend);
  };

  const handleSettingsChange = (newSettings: DetectionSettings) => {
    if (newSettings.performanceProfile !== 'full') {
      normalProfile.current = newSettings.performanceProfile;
    }
    const { triorb } = newSettings;
    if (triorb.sizesMm !== settings.triorb.sizesMm || triorb.sideMm !== settings.triorb.sideMm) {
      if (!preferences.saveSizes(triorb)) setNotice('寸法は今回のセッションでのみ有効です');
    }
    if (source && triorb.fovDeg !== settings.triorb.fovDeg) {
      if (!preferences.saveFov(source.key, triorb.fovDeg)) setNotice('画角は今回のセッションでのみ有効です');
    }
    setSettings(newSettings);
  };

  const handleToggleFullSpeed = () => {
    const enabled = settings.performanceProfile !== 'full';
    handleSettingsChange({ ...settings, performanceProfile: enabled ? 'full' : normalProfile.current });
    if (enabled) setIsDetecting(true);
  };

  const handleCameraStateChange = (status: CameraStatus, message?: string) => {
    setCameraStatus(status);
    setCameraMessage(message);

    if (status !== 'ready') {
      setSource(null);
      setCalibrating(false);
      setNotice('');
    }
    if (status === 'error' || status === 'unsupported') {
      setIsDetecting(false);
    }
  };

  return (
    <div className="size-full overflow-hidden bg-neutral-950">
      <div className="relative h-full w-full">
        <CameraView
          isDetecting={isDetecting || calibrating}
          settings={cameraSettings}
          onSourceChange={reportSource}
          onDetectionUpdate={handleDetectionUpdate}
          onCameraStateChange={handleCameraStateChange}
        />
        {calibrating && source ? (
          <CameraCalibration key={source.key} source={source} detections={detections}
            onComplete={completeCalibration} onCancel={() => setCalibrating(false)} />
        ) : (
          <>
            <DetectionInfo
              detections={detections}
              isDetecting={isDetecting}
              cameraStatus={cameraStatus}
              cameraMessage={cameraMessage}
              detectorBackend={detectorBackend}
              settings={settings}
            />
            <SettingsPanel
              onStartCalibration={source ? () => {
                setNotice('');
                setDetections([]);
                setCalibrating(true);
              } : undefined}
              detections={detections}
              settings={settings}
              onSettingsChange={handleSettingsChange}
              installState={installPrompt}
            />
            <ControlPanel
              isDetecting={isDetecting}
              cameraStatus={cameraStatus}
              detections={detections}
              detectorBackend={detectorBackend}
              settings={settings}
              onToggleDetection={handleToggleDetection}
              onToggleFullSpeed={handleToggleFullSpeed}
            />
          </>
        )}
        {notice && (
          <div role="status" className="pointer-events-none absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+11rem)] z-40 mx-auto w-fit rounded-xl bg-neutral-950/90 px-4 py-2 text-sm text-amber-200">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
