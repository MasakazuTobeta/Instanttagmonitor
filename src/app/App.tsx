import { useRef, useState } from 'react';
import { CameraView } from './components/CameraView';
import { DetectionInfo } from './components/DetectionInfo';
import { ControlPanel } from './components/ControlPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { useInstallPrompt } from './lib/useInstallPrompt';
import {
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
  const [settings, setSettings] = useState<DetectionSettings>({
    families: 'all',
    performanceProfile: 'balanced',
    triorb: { useSheetSizes: true, sideMm: 80, fovDeg: DEFAULT_FOV_DEG },
  });

  // Camera profiles can have different sensor crops even on the same phone.
  const profileFov = useRef(new Map<PerformanceProfile, number>());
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
    const { performanceProfile, triorb } = newSettings;
    if (performanceProfile === settings.performanceProfile) {
      profileFov.current.set(performanceProfile, triorb.fovDeg);
      setSettings(newSettings);
      return;
    }
    const fovDeg = profileFov.current.get(performanceProfile) ?? DEFAULT_FOV_DEG;
    setSettings({ ...newSettings, triorb: { ...triorb, fovDeg } });
  };

  const handleToggleFullSpeed = () => {
    const enabled = settings.performanceProfile !== 'full';
    handleSettingsChange({ ...settings, performanceProfile: enabled ? 'full' : normalProfile.current });
    if (enabled) setIsDetecting(true);
  };

  const handleCameraStateChange = (status: CameraStatus, message?: string) => {
    setCameraStatus(status);
    setCameraMessage(message);

    if (status === 'error' || status === 'unsupported') {
      setIsDetecting(false);
    }
  };

  return (
    <div className="size-full overflow-hidden bg-neutral-950">
      <div className="relative h-full w-full">
        <CameraView
          isDetecting={isDetecting}
          settings={settings}
          onDetectionUpdate={handleDetectionUpdate}
          onCameraStateChange={handleCameraStateChange}
        />
        <DetectionInfo
          detections={detections}
          isDetecting={isDetecting}
          cameraStatus={cameraStatus}
          cameraMessage={cameraMessage}
          detectorBackend={detectorBackend}
          settings={settings}
        />
        <SettingsPanel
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
      </div>
    </div>
  );
}
