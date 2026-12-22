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
  recording: boolean;
  online: boolean;
  imageUrl: string;
  lastSnapshotAt: string;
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
  routines: RoutineRule[];
  logs: HubLogEntry[];
  serverStartedAt: string;
}

export type NavSection =
  | 'overview'
  | 'climate'
  | 'lighting'
  | 'media'
  | 'cameras'
  | 'routines'
  | 'fastapi';
