import { SeverityLevel, SeverityThresholds } from '../crackAnalysis';

export type SceneId =
  | 'dam'
  | 'offshore'
  | 'seabed'
  | 'port'
  | 'hull'
  | 'debris'
  | 'pipeline';

export type CorePartId =
  | 'camera'
  | 'lasers'
  | 'piezo'
  | 'pressure'
  | 'altimeter'
  | 'thrusters'
  | 'tether'
  | 'shore-unit';

export type SceneTargetId = string;
export type SceneInspectableId = CorePartId | `target-${string}`;

export interface RovPhysicsPose {
  xM: number; // Normalized horizontal coordinate [0..1]
  depthM: number; // Depth in scene meters [0..maxDepthM]
  vx: number; // Normalized horizontal velocity (1/s)
  vy: number; // Vertical velocity (m/s)
  headingDeg: number; // Heading for top-down plan mode (0 = East/Right)
  altitudeM: number; // Altitude above seabed (used in seabed & pipeline modes)
}

export interface SceneTarget {
  id: string;
  code: string;
  label: string;
  xM: number;
  depthM: number;
  sizeMm?: number;
  sizeLabel: string;
  targetClass: string;
  severity: SeverityLevel;
  hasLeak?: boolean;
  note: string;
  meta?: Record<string, string | number | boolean>;
}

export interface SceneHazard {
  id: string;
  type: 'current' | 'obstacle' | 'entanglement' | 'shadow' | 'prop-wash' | 'tether-drag';
  label: string;
  xM: number;
  depthM: number;
  radiusM?: number;
  widthM?: number;
  heightM?: number;
  detail: string;
}

export type GuidedBeatStage =
  | 'Approach'
  | 'Calibrate with lasers'
  | 'Measure'
  | 'Classify'
  | 'Log finding'
  | 'Return';

export interface DemoBeatKeyframe {
  timeSec: number;
  stage: GuidedBeatStage;
  xM: number;
  depthM: number;
  headingDeg?: number;
  caption: string;
  highlightTargetId: string | null;
}

export interface SceneSensorModel {
  supportsAcoustic: boolean;
  minLaserStandoffM: number;
  maxLaserStandoffM: number;
  verticalMatchToleranceM: number;
  nominalPixelSpanAtQuarterM: number;
}

export interface SceneConfig {
  id: Exclude<SceneId, 'dam'>;
  shortLabel: string;
  sceneName: string;
  siteBannerName: string;
  conceptScaleBadge?: string;
  instructions: string;
  thresholdsLine: string;
  waterlineY: number;
  depthRangeM: readonly [number, number];
  bounds: {
    minXM: number;
    maxXM: number;
    minDepthM: number;
    maxDepthM: number;
    minStandoffM: number;
  };
  initialPose: {
    xM: number;
    depthM: number;
    headingDeg?: number;
    altitudeM?: number;
  };
  targets: readonly SceneTarget[];
  hazards: readonly SceneHazard[];
  sensorModel: SceneSensorModel;
  thresholds: SeverityThresholds;
  guidedDemoBeats: readonly DemoBeatKeyframe[];
}

export interface LaserCalibrationResult {
  onSurface: boolean;
  dotDistancePx: number | null;
  scaleMmPerPx: number | null;
  standoffM: number;
  statusLabel: string;
}

export interface ScenePartDetails {
  id: SceneInspectableId;
  name: string;
  whatItIs: string;
  howItWorks: string;
  status: 'Idle' | 'Active' | 'Alert';
  severity?: SeverityLevel;
  readings: readonly { label: string; value: string }[];
  awsService: string;
  honestyNote: string;
}
