export type ClimateProtocol = 'SmartThings API' | 'Tuya LAN' | 'Broadlink IR';
export type ClimateMode = 'cool' | 'fan' | 'dry' | 'auto';
export type FanSpeed = 'low' | 'medium' | 'high' | 'turbo';

export interface ClimateDevice {
  id: string;
  name: string;
  room: string;
  protocol: ClimateProtocol;
  endpoint: string;
  online: boolean;
  power: boolean;
  targetTemp: number;
  ambientTemp: number;
  humidity: number;
  mode: ClimateMode;
  fanSpeed: FanSpeed;
  swing: boolean;
  lastCommand: string;
  updatedAt: string;
}

export interface ClimateScanResult {
  ip: string;
  port: number;
  latencyMs: number;
  protocol: ClimateProtocol;
  brand: string;
  suggestedName: string;
  endpoint: string;
  mac?: string;
  note?: string;
  alreadyAdded: boolean;
}

export interface ClimateScanResponse {
  subnet: string;
  scannedAt: string;
  durationMs: number;
  found: ClimateScanResult[];
}

export interface SmartThingsStatusResponse {
  configured: boolean;
  envPath?: string;
  source?: 'env' | 'file' | 'none';
}

export interface SmartThingsDiscoveredDevice {
  deviceId: string;
  name: string;
  label: string;
  room?: string;
  manufacturerName?: string;
  model?: string;
  endpoint: string;
  alreadyAdded: boolean;
  isAirConditioner: boolean;
  status?: {
    online?: boolean;
    power?: boolean;
    targetTemp?: number;
    ambientTemp?: number;
    humidity?: number;
    mode?: ClimateMode;
    fanSpeed?: FanSpeed;
    swing?: boolean;
  };
}

export interface SmartThingsDevicesResponse {
  configured: boolean;
  devices: SmartThingsDiscoveredDevice[];
  totalAccountDevices?: number;
  showingAll?: boolean;
  fetchedAt: string;
}

export interface SmartThingsEnergySample {
  timestamp: string;
  powerWatts?: number;
  energyKwh?: number;
  deltaEnergyKwh?: number;
  savedEnergyKwh?: number;
  power?: boolean;
  targetTemp?: number;
  ambientTemp?: number;
}

export interface SmartThingsEnergyReport {
  powerWatts?: number;
  energyKwh?: number;
  deltaEnergyKwh?: number;
  savedEnergyKwh?: number;
  start?: string;
  end?: string;
  aiEnergyMode?: boolean;
  energyType?: string;
  samples?: SmartThingsEnergySample[];
}

export interface SmartThingsFilterInfo {
  status?: string;
  usagePercent?: number;
  remainingPercent?: number;
  usageHours?: number;
  capacityHours?: number;
  canReset?: boolean;
}

export interface SmartThingsSelfCheckInfo {
  status?: string;
  progress?: number;
  errors?: string[];
  supported?: boolean;
}

export interface SmartThingsDeviceDetails {
  deviceId: string;
  name: string;
  label: string;
  manufacturerName?: string;
  model?: string;
  firmwareVersion?: string;
  online?: boolean;
  lastHealthUpdate?: string;
  capabilities: string[];
  power?: boolean;
  targetTemp?: number;
  minTemp?: number;
  maxTemp?: number;
  ambientTemp?: number;
  humidity?: number;
  mode?: string;
  supportedModes?: string[];
  optionalMode?: string;
  supportedOptionalModes?: string[];
  fanMode?: string;
  supportedFanModes?: string[];
  oscillationMode?: string;
  supportedOscillationModes?: string[];
  lighting?: 'on' | 'off';
  beepEnabled?: boolean;
  autoClean?: boolean;
  childLock?: boolean;
  tropicalNightTemp?: number;
  alwaysOnSensing?: boolean;
  welcomeCooling?: boolean;
  stepCooling?: number | string;
  supportedStepCooling?: Array<number | string>;
  powerSavingWhileAway?: boolean;
  selfCheck?: SmartThingsSelfCheckInfo;
  spiMode?: string;
  doNotDisturb?: boolean;
  displayMode?: string;
  energy?: SmartThingsEnergyReport;
  filter?: SmartThingsFilterInfo;
  rawStatusUpdatedAt: string;
}

export type LightingProtocol = 'Tuya LAN' | 'MQTT' | 'Tasmota' | 'ESP32';
export type LightingKind = 'light' | 'outlet';

export interface LightingDevice {
  id: string;
  name: string;
  room: string;
  kind: LightingKind;
  protocol: LightingProtocol;
  endpoint: string;
  online: boolean;
  power: boolean;
  dimmable?: boolean;
  brightness?: number;
  colorTemp?: number;
  powerWatts?: number;
  voltage?: number;
  currentAmps?: number;
  energyKwh?: number;
  lastCommand: string;
  updatedAt: string;
}

export type MediaProtocol = 'ADB Android TV' | 'LG WebOS' | 'Samsung Tizen' | 'Broadlink IR';

export interface MediaDevice {
  id: string;
  name: string;
  room: string;
  protocol: MediaProtocol;
  endpoint: string;
  online: boolean;
  power: boolean;
  volume: number;
  muted: boolean;
  activeApp: string;
  source: string;
  playing: boolean;
  lastCommand: string;
  updatedAt: string;
}

export type StreamMode = 'snapshot' | 'hls' | 'webrtc';

export type PtzAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'leftUp'
  | 'rightUp'
  | 'leftDown'
  | 'rightDown'
  | 'zoomIn'
  | 'zoomOut'
  | 'focusNear'
  | 'focusFar'
  | 'stop'
  | 'gotoPreset'
  | 'setPreset';

export interface PtzPreset {
  id: number;
  name: string;
}

export type MosaicLayout = '1x1' | '2x2' | '3x3' | '4x4' | '1+5';

export interface MosaicPlan {
  id: string;
  name: string;
  layout: MosaicLayout;
  slots: Array<string | null>;
  tourEnabled: boolean;
}

export interface EmapCameraPin {
  cameraId: string;
  x: number;
  y: number;
  angle: number;
  fov: number;
}

export interface EmapFloor {
  id: string;
  name: string;
  imageUrl: string | null;
  pins: EmapCameraPin[];
}

export type CameraRecordingHealth = 'recording' | 'starting' | 'stalled' | 'paused' | 'error';
export type MotionSensitivity = 'low' | 'medium' | 'high';
export type MotionCategory = 'person' | 'car' | 'bicycle' | 'motorcycle' | 'animal' | 'other';

export interface MotionDetectionObject {
  category: MotionCategory;
  label: string;
  score: number;
}

export interface MotionEvent {
  id: string;
  cameraId: string;
  cameraName: string;
  room: string;
  timestamp: string;
  intensity: number;
  sensitivity: MotionSensitivity;
  snapshotUrl: string | null;
  category?: MotionCategory;
  categories?: MotionCategory[];
  detections?: MotionDetectionObject[];
  classificationStatus?: 'pending' | 'classified' | 'unavailable';
}

export interface CameraDevice {
  id: string;
  name: string;
  room: string;
  rtspUrl: string;
  streamMode: StreamMode;
  hlsPath: string;
  resolution: string;
  fps: number;
  motionDetection: boolean;
  motionSensitivity?: MotionSensitivity;
  lastMotionAt?: string | null;
  motionDetectorActive?: boolean;
  recording: boolean;
  online: boolean;
  imageUrl: string;
  lastSnapshotAt: string;
  quotaGb?: number;
  retentionDays?: number;
  loopRecording?: boolean;
  hasCredentials?: boolean;
  ptzEnabled?: boolean;
  ptzPort?: number;
  ptzPresets?: PtzPreset[];
  recordingHealth?: CameraRecordingHealth;
  lastRecordedAt?: string | null;
  recordingError?: string | null;
}

export interface StorageConfig {
  recordingsDir: string;
  totalQuotaGb: number;
  autoCleanup: boolean;
  segmentMinutes: number;
  cleanupIntervalMinutes: number;
  lastCleanupAt: string | null;
  lastFreedBytes: number;
}

export interface CameraStorageUsage {
  cameraId: string;
  name: string;
  room: string;
  recording: boolean;
  quotaGb: number;
  retentionDays: number;
  loopRecording: boolean;
  usedBytes: number;
  fileCount: number;
  oldestFileAt: string | null;
}

export interface StorageDiskStatus {
  recordingsDir: string;
  dirExists: boolean;
  totalBytes: number;
  freeBytes: number;
  diskUsedBytes: number;
  recordingsUsedBytes: number;
  totalAllocatedGb: number;
  perCamera: CameraStorageUsage[];
}

export interface StorageStatusResponse {
  config: StorageConfig;
  disk: StorageDiskStatus;
}

export interface CacheCleanupBucket {
  files: number;
  bytes: number;
}

export interface CacheCleanupResponse {
  deletedFiles: number;
  freedBytes: number;
  breakdown: {
    tempExports: CacheCleanupBucket;
    streamsCache: CacheCleanupBucket;
    orphanSnapshots: CacheCleanupBucket;
    incompleteRecordings: CacheCleanupBucket;
    npmCache: CacheCleanupBucket;
  };
  disk: StorageDiskStatus;
}

export interface DetectedStorageDisk {
  id: string;
  name: string;
  devicePath: string;
  model: string;
  label: string;
  fstype: string;
  transport: string;
  removable: boolean;
  readonly: boolean;
  type: string;
  mounted: boolean;
  mountpoint: string | null;
  suggestedDir: string | null;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  writable: boolean;
  isSystemRoot: boolean;
  isCurrent: boolean;
  hasFilesystem?: boolean;
  canFormat?: boolean;
  needsPermission?: boolean;
  mountHint: string | null;
}

export interface StorageDisksResponse {
  scannedAt: string;
  currentDir: string;
  helperReady: boolean;
  setupCommand: string;
  disks: DetectedStorageDisk[];
}

export interface RecordingItem {
  id: string;
  cameraId: string;
  cameraName: string;
  room: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: string;
  dateKey: string;
  extension: string;
  isVideo: boolean;
  isImage: boolean;
}

export interface RecordingDaySummary {
  videoCount: number;
  imageCount: number;
  totalBytes: number;
}

export interface RecordingsListResponse {
  recordingsDir: string;
  totalCount: number;
  totalBytes: number;
  dates: string[];
  daySummary?: Record<string, RecordingDaySummary>;
  cameras: Array<{cameraId: string; name: string; room: string; fileCount: number}>;
  items: RecordingItem[];
}

export interface RecordingProbeResponse {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
}

export interface DiscoveredCamera {
  ip: string;
  port: number;
  alreadyAdded: boolean;
  latencyMs: number;
}

export interface CameraScanResult {
  subnet: string;
  scannedAt: string;
  durationMs: number;
  found: DiscoveredCamera[];
}

export type RoutineTriggerType = 'cron' | 'manual' | 'event';

export interface RoutineAction {
  id: string;
  module: 'climate' | 'lighting' | 'media';
  deviceId: string;
  deviceName: string;
  commandLabel: string;
  payload: Record<string, unknown>;
}

export interface RoutineRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  triggerType: RoutineTriggerType;
  cronTime: string;
  days: string[];
  eventCondition?: string;
  actions: RoutineAction[];
  lastRunAt: string | null;
  runCount: number;
}

export type HubModuleCategory =
  | 'Clima'
  | 'Iluminação'
  | 'Mídia & TV'
  | 'Câmeras'
  | 'Armazenamento'
  | 'Rotinas'
  | 'Servidor';

export interface HubLogEntry {
  id: string;
  timestamp: string;
  module: HubModuleCategory;
  protocol: string;
  message: string;
  payload: string;
}

export interface HubState {
  climate: ClimateDevice[];
  lighting: LightingDevice[];
  media: MediaDevice[];
  cameras: CameraDevice[];
  mosaicPlans?: MosaicPlan[];
  emaps?: EmapFloor[];
  motionEvents?: MotionEvent[];
  routines: RoutineRule[];
  logs: HubLogEntry[];
  storageConfig: StorageConfig;
  serverStartedAt: string;
}

export type NavSection =
  | 'overview'
  | 'climate'
  | 'lighting'
  | 'media'
  | 'cameras'
  | 'recordings'
  | 'storage'
  | 'routines'
  | 'fastapi';
