import { familyLabel } from '../lib/triOrbPreferences';

export type TagType = 'AprilTag' | 'AprilTag2' | 'AprilTag3' | 'ArUco' | 'TriOrb';
export type CameraStatus = 'requesting' | 'ready' | 'error' | 'unsupported';
export type DetectionCorner = [number, number];
export type PerformanceProfile = 'battery' | 'balanced' | 'precision' | 'full';
export type DetectorBackend = 'wasm' | 'unavailable';

export const APRILTAG_FAMILIES = [
  'tag36h11', 'tag25h9', 'tag16h5', 'tagCircle21h7', 'tagCircle49h12',
  'tagStandard41h12', 'tagStandard52h13',
] as const;

export const ARUCO_FAMILIES = [
  'DICT_4X4_50', 'DICT_4X4_100', 'DICT_4X4_250', 'DICT_4X4_1000',
  'DICT_5X5_50', 'DICT_5X5_100', 'DICT_5X5_250', 'DICT_5X5_1000',
  'DICT_6X6_50', 'DICT_6X6_100', 'DICT_6X6_250', 'DICT_6X6_1000',
  'DICT_7X7_50', 'DICT_7X7_100', 'DICT_7X7_250', 'DICT_7X7_1000',
] as const;

export const TRIORB_FAMILIES = ['TriOrb512', 'TriOrb_Arc_5x5', 'TriOrb_Arc_7x7'] as const;
export const REALTIME_DETECTOR_FAMILIES = [...APRILTAG_FAMILIES, ...ARUCO_FAMILIES, ...TRIORB_FAMILIES] as const;
export type RealtimeDetectorFamily = (typeof REALTIME_DETECTOR_FAMILIES)[number];
export const REALTIME_DETECTOR_FAMILY_MASKS = Object.fromEntries(
  REALTIME_DETECTOR_FAMILIES.map((family, index) => [family, 1 << index]),
) as Record<RealtimeDetectorFamily, number>;

export const REALTIME_DETECTOR_ALL_FAMILY_MASK = REALTIME_DETECTOR_FAMILIES.reduce(
  (mask, family) => mask | REALTIME_DETECTOR_FAMILY_MASKS[family], 0,
);

export interface CameraSource {
  key: string;
  width: number;
  height: number;
}

export interface TriOrbSettings {
  calibrating?: boolean;
  sizesMm: Record<string, number>;
  sideMm: number | null;
  fovDeg: number;
}

export interface TriOrbPosition {
  sideMm: number;
  xMm: number;
  yMm: number;
  zMm: number;
  distanceMm: number;
  refined: boolean;
  poseErrorPx: number;
}

export interface DetectionResult {
  id: number;
  corners: [DetectionCorner, DetectionCorner, DetectionCorner, DetectionCorner];
  tagType?: TagType;
  family?: string;
  position?: TriOrbPosition;
  needsSize?: boolean;
}

export const TAG_FAMILIES: Record<TagType, string[]> = {
  AprilTag: [
    'tag36h11',
    'tag25h9',
    'tag16h5',
    'tagCircle21h7',
    'tagCircle49h12',
    'tagStandard41h12',
    'tagStandard52h13'
  ],
  AprilTag2: ['tag36h11', 'tag25h9', 'tag16h5'],
  AprilTag3: ['tag36h11', 'tag25h9', 'tag16h5'],
  TriOrb: [...TRIORB_FAMILIES],
  ArUco: [
    'DICT_4X4_50',
    'DICT_4X4_100',
    'DICT_4X4_250',
    'DICT_4X4_1000',
    'DICT_5X5_50',
    'DICT_5X5_100',
    'DICT_5X5_250',
    'DICT_5X5_1000',
    'DICT_6X6_50',
    'DICT_6X6_100',
    'DICT_6X6_250',
    'DICT_6X6_1000',
    'DICT_7X7_50',
    'DICT_7X7_100',
    'DICT_7X7_250',
    'DICT_7X7_1000'
  ]
};

export interface PerformanceProfileConfig {
  label: string;
  description: string;
  width: number;
  height: number;
  frameSkip: number;
}

export const PERFORMANCE_PROFILES: Record<PerformanceProfile, PerformanceProfileConfig> = {
  battery: {
    label: 'Battery Saver',
    description: '640x480 / 5フレームごとに検出',
    width: 640,
    height: 480,
    frameSkip: 5,
  },
  balanced: {
    label: 'Balanced',
    description: '960x540 / 3フレームごとに検出',
    width: 960,
    height: 540,
    frameSkip: 3,
  },
  full: {
    label: '全力モード',
    description: '高解像度の映像を維持し、検出速度に合わせて探索解像度を自動調整',
    width: 16384,
    height: 16384,
    frameSkip: 1,
  },
  precision: {
    label: 'Precision',
    description: '1280x720 / 2フレームごとに検出',
    width: 1280,
    height: 720,
    frameSkip: 2,
  },
};

export interface DetectionSettings {
  families: RealtimeDetectorFamily[] | 'all';
  performanceProfile: PerformanceProfile;
  triorb: TriOrbSettings;
}

export function getRealtimeDetectorFamilies(settings: DetectionSettings): RealtimeDetectorFamily[] {
  if (settings.families === 'all') {
    return [...REALTIME_DETECTOR_FAMILIES];
  }

  return settings.families.filter(
    (family): family is RealtimeDetectorFamily => family in REALTIME_DETECTOR_FAMILY_MASKS,
  );
}

export function areAllRealtimeFamiliesSelected(settings: DetectionSettings) {
  return settings.families === 'all' || getRealtimeDetectorFamilies(settings).length === REALTIME_DETECTOR_FAMILIES.length;
}

export function getRealtimeDetectorFamilyMask(settings: DetectionSettings) {
  return getRealtimeDetectorFamilies(settings).reduce(
    (mask, family) => mask | REALTIME_DETECTOR_FAMILY_MASKS[family],
    0,
  );
}

export function isRealtimeDetectionSupported(settings: DetectionSettings) {
  return getRealtimeDetectorFamilies(settings).length > 0;
}

export function getRealtimeDetectorSelectionLabel(settings: DetectionSettings) {
  const families = getRealtimeDetectorFamilies(settings);

  if (families.length === 0) {
    return 'None';
  }

  if (areAllRealtimeFamiliesSelected(settings)) {
    return 'ALL';
  }

  if (families.length === 1) {
    return familyLabel(families[0]);
  }

  if (families.length === 2) {
    return families.map(familyLabel).join(', ');
  }

  return `${families.length} families`;
}

export function getRealtimeDetectorLabel(settings: DetectionSettings) {
  return `Tags ${getRealtimeDetectorSelectionLabel(settings)}`;
}

export interface DetectionJob {
  width: number;
  height: number;
  frame: number;
  generation: number;
  settings: DetectionSettings;
}

interface NativeRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  family: string;
  id: number;
  grayscale: ArrayBuffer;
}

export interface DetectionWorkerRequest extends DetectionJob {
  sourceWidth?: number;
  sourceHeight?: number;
  regions?: NativeRegion[];
  type: 'detect';
  grayscale: ArrayBuffer;
}

export interface DetectionWorkerResponse {
  type: 'result';
  frame: number;
  generation: number;
  error?: string;
  detections: DetectionResult[];
  backend: DetectorBackend;
}
