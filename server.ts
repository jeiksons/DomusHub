import {execFile} from 'child_process';
import express from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import {fileURLToPath} from 'url';
import {WebSocket, WebSocketServer} from 'ws';
import type {
  CameraDevice,
  ClimateDevice,
  HubLogEntry,
  HubModuleCategory,
  HubState,
  LightingDevice,
  MediaDevice,
  RoutineRule,
} from './src/types/hub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const STREAMS_DIR = path.resolve(__dirname, 'streams');
const STATE_FILE = path.join(DATA_DIR, 'hub_state.json');
const RULES_FILE = path.join(DATA_DIR, 'rules.json');

if (!fs.existsSync(STREAMS_DIR)) {
  fs.mkdirSync(STREAMS_DIR, {recursive: true});
}

function isValidRtspUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'rtsp:' || parsed.protocol === 'rtsps:';
  } catch {
    return false;
  }
}

function captureRtspSnapshot(camId: string, rtspUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const safeId = camId.replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${safeId}_snapshot.jpg`;
    const outputPath = path.join(STREAMS_DIR, fileName);
    execFile(
      'ffmpeg',
      ['-y', '-rtsp_transport', 'tcp', '-i', rtspUrl, '-frames:v', '1', '-q:v', '4', outputPath],
      {timeout: 10000},
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(`/streams/${fileName}?t=${Date.now()}`);
      },
    );
  });
}

function detectLocalSubnet(): string {
  const interfaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const parts = info.address.split('.');
      if (parts.length !== 4) continue;
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      // Prefer typical home LAN ranges over Docker bridge subnets
      if (parts[0] === '192' && parts[1] === '168') {
        return prefix;
      }
      if (parts[0] === '10') {
        candidates.unshift(prefix);
      } else {
        candidates.push(prefix);
      }
    }
  }
  return candidates[0] ?? '192.168.0';
}

function isValidSubnetPrefix(raw: string): boolean {
  const parts = raw.trim().split('.');
  if (parts.length !== 3) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function probeTcpPort(ip: string, port: number, timeoutMs = 450): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (latency: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(latency);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Date.now() - start));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
    socket.connect(port, ip);
  });
}

async function scanLanForRtspCameras(subnetPrefix: string): Promise<Array<{ip: string; port: number; latencyMs: number}>> {
  const ports = [554, 8554];
  const targets: Array<{ip: string; port: number}> = [];
  for (let host = 1; host <= 254; host++) {
    const ip = `${subnetPrefix}.${host}`;
    for (const port of ports) {
      targets.push({ip, port});
    }
  }

  const found: Array<{ip: string; port: number; latencyMs: number}> = [];
  const batchSize = 64;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (target) => {
        const latencyMs = await probeTcpPort(target.ip, target.port, 450);
        return latencyMs !== null ? {...target, latencyMs} : null;
      }),
    );
    for (const item of results) {
      if (item) found.push(item);
    }
  }

  return found.sort((a, b) => {
    const octA = Number(a.ip.split('.')[3]);
    const octB = Number(b.ip.split('.')[3]);
    return octA - octB || a.port - b.port;
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createInitialState(): HubState {
  const ts = nowIso();
  const climate: ClimateDevice[] = [
    {
      id: 'ac-sala',
      name: 'Split Sala Inverter',
      room: 'Sala de Estar',
      protocol: 'SmartThings API',
      endpoint: 'st://device/88a1-windfree-sala',
      online: true,
      power: true,
      targetTemp: 23,
      ambientTemp: 24.4,
      humidity: 54,
      mode: 'cool',
      fanSpeed: 'medium',
      swing: true,
      lastCommand: 'setCoolingSetpoint(23°C)',
      updatedAt: ts,
    },
    {
      id: 'ac-quarto',
      name: 'Ar-Condicionado Suíte',
      room: 'Quarto Principal',
      protocol: 'Tuya LAN',
      endpoint: '192.168.1.54 · id=bf92c1e0',
      online: true,
      power: false,
      targetTemp: 21,
      ambientTemp: 25.1,
      humidity: 58,
      mode: 'cool',
      fanSpeed: 'low',
      swing: false,
      lastCommand: 'dp_1: false (Standby)',
      updatedAt: ts,
    },
    {
      id: 'ac-escritorio',
      name: 'Climatizador Escritório',
      room: 'Escritório',
      protocol: 'Broadlink IR',
      endpoint: '192.168.1.60 · RM4 Mini',
      online: true,
      power: true,
      targetTemp: 22,
      ambientTemp: 23.8,
      humidity: 50,
      mode: 'auto',
      fanSpeed: 'auto' as unknown as 'medium',
      swing: false,
      lastCommand: 'IR_SEND(code_22c_cool)',
      updatedAt: ts,
    },
  ];
  // Ensure valid fanSpeed type
  climate[2].fanSpeed = 'medium';

  const lighting: LightingDevice[] = [
    {
      id: 'light-sala-teto',
      name: 'Painel LED Principal',
      room: 'Sala de Estar',
      kind: 'light',
      protocol: 'MQTT',
      endpoint: 'esp32/sala/luz-teto',
      online: true,
      power: true,
      dimmable: true,
      brightness: 78,
      colorTemp: 4000,
      lastCommand: 'MQTT PUB {"state":"ON","brightness":78}',
      updatedAt: ts,
    },
    {
      id: 'light-sala-sanca',
      name: 'Fita LED Sanca',
      room: 'Sala de Estar',
      kind: 'light',
      protocol: 'Tuya LAN',
      endpoint: '192.168.1.41 · dp_20',
      online: true,
      power: true,
      dimmable: true,
      brightness: 45,
      colorTemp: 3000,
      lastCommand: 'tuya.set_brightness(45%)',
      updatedAt: ts,
    },
    {
      id: 'light-cozinha',
      name: 'Spots Bancada',
      room: 'Cozinha',
      kind: 'light',
      protocol: 'Tasmota',
      endpoint: 'http://192.168.1.47/cm?cmnd=Power',
      online: true,
      power: false,
      dimmable: false,
      brightness: 100,
      colorTemp: 5000,
      lastCommand: 'Tasmota Power1 OFF',
      updatedAt: ts,
    },
    {
      id: 'light-varanda',
      name: 'Arandela Varanda',
      room: 'Varanda Gourmet',
      kind: 'light',
      protocol: 'ESP32',
      endpoint: 'esp32/varanda/rele-01',
      online: true,
      power: true,
      dimmable: false,
      lastCommand: 'GPIO_14 = HIGH',
      updatedAt: ts,
    },
    {
      id: 'plug-rack-sala',
      name: 'Tomada Rack & Som',
      room: 'Sala de Estar',
      kind: 'outlet',
      protocol: 'Tasmota',
      endpoint: 'http://192.168.1.48 · Sonoff POW',
      online: true,
      power: true,
      powerWatts: 142.6,
      voltage: 127.4,
      currentAmps: 1.12,
      energyKwh: 1.84,
      lastCommand: 'SENSOR TELE: 142.6W',
      updatedAt: ts,
    },
    {
      id: 'plug-cafe',
      name: 'Tomada Cafeteira',
      room: 'Cozinha',
      kind: 'outlet',
      protocol: 'Tuya LAN',
      endpoint: '192.168.1.51 · Plug 16A',
      online: true,
      power: false,
      powerWatts: 0.0,
      voltage: 127.2,
      currentAmps: 0.0,
      energyKwh: 0.42,
      lastCommand: 'dp_1: false',
      updatedAt: ts,
    },
  ];

  const media: MediaDevice[] = [
    {
      id: 'tv-sala',
      name: 'LG OLED 55" Sala',
      room: 'Sala de Estar',
      protocol: 'LG WebOS',
      endpoint: 'ws://192.168.1.72:3000 (SSAP)',
      online: true,
      power: true,
      volume: 24,
      muted: false,
      activeApp: 'YouTube',
      source: 'HDMI 1',
      playing: true,
      lastCommand: 'ssap://system.launcher/launch(youtube.leanback.v4)',
      updatedAt: ts,
    },
    {
      id: 'tv-quarto',
      name: 'Mi Box S Quarto',
      room: 'Quarto Principal',
      protocol: 'ADB Android TV',
      endpoint: '192.168.1.75:5555 (ADB TCP)',
      online: true,
      power: false,
      volume: 16,
      muted: false,
      activeApp: 'Netflix',
      source: 'Android TV',
      playing: false,
      lastCommand: 'adb shell input keyevent KEYCODE_SLEEP',
      updatedAt: ts,
    },
    {
      id: 'soundbar-sala',
      name: 'Soundbar Sala 3.1',
      room: 'Sala de Estar',
      protocol: 'Broadlink IR',
      endpoint: '192.168.1.60 · RM4 Mini IR',
      online: true,
      power: true,
      volume: 30,
      muted: false,
      activeApp: 'ARC Óptico',
      source: 'HDMI ARC',
      playing: true,
      lastCommand: 'IR_SEND(VOL_UP)',
      updatedAt: ts,
    },
  ];

  const cameras: CameraDevice[] = [
    {
      id: 'cam-entrada',
      name: 'Entrada & Garagem',
      room: 'Área Externa',
      rtspUrl: 'rtsp://admin:****@192.168.1.90:554/h264Preview_01_main',
      streamMode: 'hls',
      hlsPath: '/streams/cam-entrada/index.m3u8',
      resolution: '2560×1440',
      fps: 24,
      motionDetection: true,
      recording: true,
      online: true,
      imageUrl: '/src/assets/images/cam_entrada_garagem_1797552185555.jpg',
      lastSnapshotAt: ts,
    },
    {
      id: 'cam-sala',
      name: 'Sala de Estar',
      room: 'Sala de Estar',
      rtspUrl: 'rtsp://admin:****@192.168.1.91:554/stream1',
      streamMode: 'snapshot',
      hlsPath: '/streams/cam-sala/index.m3u8',
      resolution: '1920×1080',
      fps: 20,
      motionDetection: false,
      recording: false,
      online: true,
      imageUrl: '/src/assets/images/cam_sala_estar_1797552185953.jpg',
      lastSnapshotAt: ts,
    },
    {
      id: 'cam-varanda',
      name: 'Varanda Gourmet',
      room: 'Varanda Gourmet',
      rtspUrl: 'rtsp://admin:****@192.168.1.92:554/ch0_0.264',
      streamMode: 'webrtc',
      hlsPath: '/streams/cam-varanda/index.m3u8',
      resolution: '1920×1080',
      fps: 30,
      motionDetection: true,
      recording: true,
      online: true,
      imageUrl: '/src/assets/images/cam_varanda_gourmet_1797552186206.jpg',
      lastSnapshotAt: ts,
    },
  ];

  const routines: RoutineRule[] = [
    {
      id: 'rotina-bom-dia',
      name: 'Bom Dia & Café',
      description: 'Liga tomada da cafeteira, acende cozinha e desliga ar da suíte às 07:00.',
      enabled: true,
      triggerType: 'cron',
      cronTime: '07:00',
      days: ['seg', 'ter', 'qua', 'qui', 'sex'],
      actions: [
        {
          id: 'act-1',
          module: 'lighting',
          deviceId: 'plug-cafe',
          deviceName: 'Tomada Cafeteira',
          commandLabel: 'Ligar tomada',
          payload: {power: true},
        },
        {
          id: 'act-2',
          module: 'lighting',
          deviceId: 'light-cozinha',
          deviceName: 'Spots Bancada',
          commandLabel: 'Acender iluminação',
          payload: {power: true},
        },
        {
          id: 'act-3',
          module: 'climate',
          deviceId: 'ac-quarto',
          deviceName: 'Ar-Condicionado Suíte',
          commandLabel: 'Desligar ar-condicionado',
          payload: {power: false},
        },
      ],
      lastRunAt: null,
      runCount: 14,
    },
    {
      id: 'rotina-cinema',
      name: 'Modo Cinema na Sala',
      description: 'Reduz sanca para 20%, desliga painel principal, ajusta split para 22°C e liga TV.',
      enabled: true,
      triggerType: 'manual',
      cronTime: '20:30',
      days: ['sex', 'sab', 'dom'],
      actions: [
        {
          id: 'act-4',
          module: 'lighting',
          deviceId: 'light-sala-teto',
          deviceName: 'Painel LED Principal',
          commandLabel: 'Desligar teto',
          payload: {power: false},
        },
        {
          id: 'act-5',
          module: 'lighting',
          deviceId: 'light-sala-sanca',
          deviceName: 'Fita LED Sanca',
          commandLabel: 'Dimerizar 20%',
          payload: {power: true, brightness: 20, colorTemp: 2700},
        },
        {
          id: 'act-6',
          module: 'climate',
          deviceId: 'ac-sala',
          deviceName: 'Split Sala Inverter',
          commandLabel: 'Ajustar 22°C',
          payload: {power: true, targetTemp: 22, mode: 'cool'},
        },
        {
          id: 'act-7',
          module: 'media',
          deviceId: 'tv-sala',
          deviceName: 'LG OLED 55" Sala',
          commandLabel: 'Ligar TV em Netflix',
          payload: {power: true, activeApp: 'Netflix'},
        },
      ],
      lastRunAt: null,
      runCount: 6,
    },
    {
      id: 'rotina-boa-noite',
      name: 'Boa Noite Automático',
      description: 'Apaga luzes da sala e varanda, desliga TV e liga ar-condicionado da suíte em 21°C.',
      enabled: true,
      triggerType: 'cron',
      cronTime: '23:15',
      days: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'],
      actions: [
        {
          id: 'act-8',
          module: 'lighting',
          deviceId: 'light-sala-teto',
          deviceName: 'Painel LED Principal',
          commandLabel: 'Desligar teto',
          payload: {power: false},
        },
        {
          id: 'act-9',
          module: 'lighting',
          deviceId: 'light-varanda',
          deviceName: 'Arandela Varanda',
          commandLabel: 'Desligar varanda',
          payload: {power: false},
        },
        {
          id: 'act-10',
          module: 'media',
          deviceId: 'tv-sala',
          deviceName: 'LG OLED 55" Sala',
          commandLabel: 'Desligar TV',
          payload: {power: false, playing: false},
        },
        {
          id: 'act-11',
          module: 'climate',
          deviceId: 'ac-quarto',
          deviceName: 'Ar-Condicionado Suíte',
          commandLabel: 'Ligar em 21°C',
          payload: {power: true, targetTemp: 21, mode: 'cool', fanSpeed: 'low'},
        },
      ],
      lastRunAt: null,
      runCount: 28,
    },
  ];

  const logs: HubLogEntry[] = [
    {
      id: createId('log'),
      timestamp: ts,
      module: 'Servidor',
      protocol: 'HTTP REST + WebSocket',
      message: 'Servidor Central inicializado com regras locais em rules.json',
      payload: 'port=3000 · ws=/ws · scheduler=15s',
    },
    {
      id: createId('log'),
      timestamp: ts,
      module: 'Iluminação',
      protocol: 'Tasmota',
      message: 'Telemetria recebida de Tomada Rack & Som',
      payload: 'POWER=ON · 142.6W · 127.4V · 1.12A',
    },
  ];

  return {
    climate,
    lighting,
    media,
    cameras,
    routines,
    logs,
    serverStartedAt: ts,
  };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
}

function loadState(): HubState {
  ensureDataDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as HubState;
      if (parsed && Array.isArray(parsed.climate) && Array.isArray(parsed.routines)) {
        return parsed;
      }
    } catch {
      // fallback to initial state
    }
  }
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state: HubState): void {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  fs.writeFileSync(RULES_FILE, JSON.stringify(state.routines, null, 2), 'utf-8');
}

const hubState: HubState = loadState();

function appendLog(
  module: HubModuleCategory,
  protocol: string,
  message: string,
  payload: string,
): HubLogEntry {
  const entry: HubLogEntry = {
    id: createId('log'),
    timestamp: nowIso(),
    module,
    protocol,
    message,
    payload,
  };
  hubState.logs = [entry, ...hubState.logs].slice(0, 60);
  return entry;
}

const wsClients = new Set<WebSocket>();

function broadcastEvent(type: string, data: unknown): void {
  const packet = JSON.stringify({type, data, timestamp: nowIso()});
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(packet);
    }
  }
}

function broadcastStateUpdate(logEntry?: HubLogEntry): void {
  saveState(hubState);
  broadcastEvent('state:updated', {state: hubState, log: logEntry ?? null});
}

function applyClimateCommand(id: string, body: Record<string, unknown>): ClimateDevice | null {
  const device = hubState.climate.find((d) => d.id === id);
  if (!device) return null;

  if (typeof body.power === 'boolean') device.power = body.power;
  if (typeof body.targetTemp === 'number') {
    device.targetTemp = Math.min(30, Math.max(16, Math.round(body.targetTemp)));
  }
  if (typeof body.mode === 'string' && ['cool', 'fan', 'dry', 'auto'].includes(body.mode)) {
    device.mode = body.mode as ClimateDevice['mode'];
  }
  if (
    typeof body.fanSpeed === 'string' &&
    ['low', 'medium', 'high', 'turbo'].includes(body.fanSpeed)
  ) {
    device.fanSpeed = body.fanSpeed as ClimateDevice['fanSpeed'];
  }
  if (typeof body.swing === 'boolean') device.swing = body.swing;

  device.updatedAt = nowIso();
  const cmdSummary =
    typeof body.irTest === 'string'
      ? `IR_SEND(${body.irTest})`
      : `${device.power ? 'ON' : 'OFF'} · ${device.targetTemp}°C · ${device.mode} · fan=${device.fanSpeed}`;
  device.lastCommand = cmdSummary;

  const log = appendLog('Clima', device.protocol, `${device.name}: ${cmdSummary}`, device.endpoint);
  broadcastStateUpdate(log);
  return device;
}

function applyLightingCommand(id: string, body: Record<string, unknown>): LightingDevice | null {
  const device = hubState.lighting.find((d) => d.id === id);
  if (!device) return null;

  if (typeof body.power === 'boolean') device.power = body.power;
  if (typeof body.brightness === 'number' && device.dimmable) {
    device.brightness = Math.min(100, Math.max(1, Math.round(body.brightness)));
  }
  if (typeof body.colorTemp === 'number' && device.dimmable) {
    device.colorTemp = Math.min(6500, Math.max(2700, Math.round(body.colorTemp)));
  }

  if (device.kind === 'outlet') {
    if (device.power) {
      device.powerWatts = device.id === 'plug-cafe' ? 980.4 : 142.6;
      device.currentAmps = Number((device.powerWatts / (device.voltage || 127)).toFixed(2));
    } else {
      device.powerWatts = 0;
      device.currentAmps = 0;
    }
  }

  device.updatedAt = nowIso();
  const cmdSummary =
    device.kind === 'light'
      ? `${device.power ? 'ON' : 'OFF'}${device.dimmable ? ` · ${device.brightness}% · ${device.colorTemp}K` : ''}`
      : `${device.power ? 'ON' : 'OFF'} · ${device.powerWatts?.toFixed(1) ?? '0.0'}W`;
  device.lastCommand = cmdSummary;

  const log = appendLog(
    'Iluminação',
    device.protocol,
    `${device.name}: ${cmdSummary}`,
    device.endpoint,
  );
  broadcastStateUpdate(log);
  return device;
}

function applyMediaCommand(id: string, body: Record<string, unknown>): MediaDevice | null {
  const device = hubState.media.find((d) => d.id === id);
  if (!device) return null;

  if (typeof body.power === 'boolean') device.power = body.power;
  if (typeof body.volume === 'number') {
    device.volume = Math.min(100, Math.max(0, Math.round(body.volume)));
  }
  if (typeof body.volumeDelta === 'number') {
    device.volume = Math.min(100, Math.max(0, device.volume + body.volumeDelta));
  }
  if (typeof body.muted === 'boolean') device.muted = body.muted;
  if (typeof body.activeApp === 'string') {
    device.activeApp = body.activeApp;
    device.power = true;
  }
  if (typeof body.source === 'string') {
    device.source = body.source;
    device.power = true;
  }
  if (typeof body.playing === 'boolean') device.playing = body.playing;

  const keyCode = typeof body.keyCode === 'string' ? body.keyCode : null;
  device.updatedAt = nowIso();

  let cmdSummary = `${device.power ? 'ON' : 'OFF'} · Vol ${device.volume}${device.muted ? ' (Mudo)' : ''}`;
  if (keyCode) {
    cmdSummary =
      device.protocol === 'ADB Android TV'
        ? `adb shell input keyevent ${keyCode}`
        : `${device.protocol} · ${keyCode}`;
  } else if (typeof body.activeApp === 'string') {
    cmdSummary = `Abrir app ${body.activeApp}`;
  }
  device.lastCommand = cmdSummary;

  const log = appendLog(
    'Mídia & TV',
    device.protocol,
    `${device.name}: ${cmdSummary}`,
    device.endpoint,
  );
  broadcastStateUpdate(log);
  return device;
}

function executeRoutineById(id: string, triggerSource: 'manual' | 'scheduler'): RoutineRule | null {
  const routine = hubState.routines.find((r) => r.id === id);
  if (!routine) return null;

  for (const action of routine.actions) {
    if (action.module === 'climate') {
      applyClimateCommand(action.deviceId, action.payload);
    } else if (action.module === 'lighting') {
      applyLightingCommand(action.deviceId, action.payload);
    } else if (action.module === 'media') {
      applyMediaCommand(action.deviceId, action.payload);
    }
  }

  routine.lastRunAt = nowIso();
  routine.runCount += 1;

  const log = appendLog(
    'Rotinas',
    triggerSource === 'scheduler' ? 'APScheduler Cron' : 'Execução Manual',
    `Rotina "${routine.name}" executada (${routine.actions.length} ações)`,
    `rules.json · id=${routine.id}`,
  );
  broadcastStateUpdate(log);
  return routine;
}

// APScheduler-style local cron evaluator (checks every 15s, avoids firing twice in same minute)
const executedMinuteCache = new Map<string, string>();
const WEEKDAY_CODES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

function runSchedulerTick(): void {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const currentTime = `${hh}:${mm}`;
  const currentDay = WEEKDAY_CODES[now.getDay()];
  const minuteKey = `${now.toDateString()}-${currentTime}`;

  for (const routine of hubState.routines) {
    if (!routine.enabled || routine.triggerType !== 'cron') continue;
    if (routine.cronTime !== currentTime) continue;
    if (routine.days.length > 0 && !routine.days.includes(currentDay)) continue;
    if (executedMinuteCache.get(routine.id) === minuteKey) continue;

    executedMinuteCache.set(routine.id, minuteKey);
    executeRoutineById(routine.id, 'scheduler');
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  // REST API routes (FastAPI-compatible paths)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      engine: 'DomusHub Local Server (HTTP REST + WebSocket)',
      wsClients: wsClients.size,
      rulesFile: 'data/rules.json',
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(hubState);
  });

  app.get('/api/rules.json', (_req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="rules.json"');
    res.json(hubState.routines);
  });

  // Climate module
  app.post('/api/climate/:id/command', (req, res) => {
    const updated = applyClimateCommand(req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({error: 'Dispositivo de clima não encontrado'});
      return;
    }
    res.json(updated);
  });

  app.post('/api/climate', (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const room = String(body.room || 'Sala de Estar').trim();
    const protocol = ['SmartThings API', 'Tuya LAN', 'Broadlink IR'].includes(body.protocol)
      ? body.protocol
      : 'Tuya LAN';
    const endpoint = String(body.endpoint || '').trim() || '192.168.1.55';

    if (!name) {
      res.status(400).json({error: 'Nome do ar-condicionado é obrigatório'});
      return;
    }

    const device: ClimateDevice = {
      id: createId('ac'),
      name,
      room,
      protocol,
      endpoint,
      online: true,
      power: false,
      targetTemp: 22,
      ambientTemp: 25.0,
      humidity: 52,
      mode: 'cool',
      fanSpeed: 'medium',
      swing: false,
      lastCommand: 'Unidade registrada',
      updatedAt: nowIso(),
    };

    hubState.climate.push(device);
    const log = appendLog('Clima', protocol, `Novo ar-condicionado "${name}" em ${room}`, endpoint);
    broadcastStateUpdate(log);
    res.status(201).json(device);
  });

  app.delete('/api/climate/:id', (req, res) => {
    const idx = hubState.climate.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Dispositivo de clima não encontrado'});
      return;
    }
    const [removed] = hubState.climate.splice(idx, 1);
    const log = appendLog('Clima', removed.protocol, `Ar-condicionado "${removed.name}" removido`, removed.id);
    broadcastStateUpdate(log);
    res.json({deleted: removed.id});
  });

  // Lighting & Outlets module
  app.post('/api/lighting/:id/command', (req, res) => {
    const updated = applyLightingCommand(req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({error: 'Dispositivo de iluminação/tomada não encontrado'});
      return;
    }
    res.json(updated);
  });

  app.post('/api/lighting', (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const room = String(body.room || 'Sala de Estar').trim();
    const kind = body.kind === 'outlet' ? 'outlet' : 'light';
    const protocol = ['Tuya LAN', 'MQTT', 'Tasmota', 'ESP32'].includes(body.protocol)
      ? body.protocol
      : 'MQTT';
    const endpoint = String(body.endpoint || '').trim() || `esp32/local/${Date.now()}`;

    if (!name) {
      res.status(400).json({error: 'Nome do dispositivo é obrigatório'});
      return;
    }

    const device: LightingDevice = {
      id: createId(kind),
      name,
      room,
      kind,
      protocol,
      endpoint,
      online: true,
      power: false,
      dimmable: kind === 'light' ? Boolean(body.dimmable) : undefined,
      brightness: kind === 'light' ? 80 : undefined,
      colorTemp: kind === 'light' ? 4000 : undefined,
      powerWatts: kind === 'outlet' ? 0 : undefined,
      voltage: kind === 'outlet' ? 127 : undefined,
      currentAmps: kind === 'outlet' ? 0 : undefined,
      energyKwh: kind === 'outlet' ? 0 : undefined,
      lastCommand: 'Dispositivo registrado',
      updatedAt: nowIso(),
    };

    hubState.lighting.push(device);
    const log = appendLog(
      'Iluminação',
      protocol,
      `Novo dispositivo "${name}" adicionado em ${room}`,
      endpoint,
    );
    broadcastStateUpdate(log);
    res.status(201).json(device);
  });

  app.delete('/api/lighting/:id', (req, res) => {
    const idx = hubState.lighting.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Dispositivo não encontrado'});
      return;
    }
    const [removed] = hubState.lighting.splice(idx, 1);
    const log = appendLog('Iluminação', removed.protocol, `Dispositivo "${removed.name}" removido`, removed.id);
    broadcastStateUpdate(log);
    res.json({deleted: removed.id});
  });

  // Media & TV module
  app.post('/api/media/:id/command', (req, res) => {
    const updated = applyMediaCommand(req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({error: 'Dispositivo de mídia não encontrado'});
      return;
    }
    res.json(updated);
  });

  // Cameras module
  app.post('/api/cameras/:id/config', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const body = req.body ?? {};
    if (typeof body.streamMode === 'string' && ['snapshot', 'hls', 'webrtc'].includes(body.streamMode)) {
      cam.streamMode = body.streamMode as CameraDevice['streamMode'];
    }
    if (typeof body.motionDetection === 'boolean') cam.motionDetection = body.motionDetection;
    if (typeof body.recording === 'boolean') cam.recording = body.recording;
    if (typeof body.rtspUrl === 'string' && body.rtspUrl.trim()) cam.rtspUrl = body.rtspUrl.trim();
    cam.lastSnapshotAt = nowIso();

    const log = appendLog(
      'Câmeras',
      cam.streamMode.toUpperCase(),
      `Câmera ${cam.name} atualizada (${cam.streamMode.toUpperCase()})`,
      cam.rtspUrl,
    );
    broadcastStateUpdate(log);
    res.json(cam);
  });

  app.use('/streams', express.static(STREAMS_DIR));

  app.get('/api/cameras/subnet', (_req, res) => {
    res.json({subnet: detectLocalSubnet()});
  });

  app.post('/api/cameras/scan', async (req, res) => {
    const requested = typeof req.body?.subnet === 'string' ? req.body.subnet.trim() : '';
    const subnet = requested ? requested.replace(/\.0\/24$/, '').replace(/\.$/, '') : detectLocalSubnet();

    if (!isValidSubnetPrefix(subnet)) {
      res.status(400).json({error: 'Sub-rede inválida. Use o formato 192.168.0'});
      return;
    }

    const started = Date.now();
    const hits = await scanLanForRtspCameras(subnet);
    const existingUrls = hubState.cameras.map((c) => c.rtspUrl);
    const found = hits.map((hit) => ({
      ...hit,
      alreadyAdded: existingUrls.some((url) => url.includes(hit.ip)),
    }));
    const durationMs = Date.now() - started;

    const log = appendLog(
      'Câmeras',
      'Scanner LAN',
      `Varredura em ${subnet}.0/24 concluída: ${found.length} porta(s) RTSP encontrada(s)`,
      `${durationMs} ms · portas 554, 8554`,
    );
    broadcastStateUpdate(log);

    res.json({
      subnet,
      scannedAt: nowIso(),
      durationMs,
      found,
    });
  });

  app.post('/api/cameras/:id/snapshot', async (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }

    let snapshotMode = 'Snapshot registrado';
    if (isValidRtspUrl(cam.rtspUrl) && !cam.rtspUrl.includes('****')) {
      try {
        cam.imageUrl = await captureRtspSnapshot(cam.id, cam.rtspUrl);
        snapshotMode = 'RTSP FFmpeg';
      } catch (err) {
        snapshotMode = 'Falha RTSP';
        const reason = err instanceof Error ? err.message : 'erro ffmpeg';
        appendLog('Câmeras', 'FFmpeg', `Erro ao capturar ${cam.name}`, reason);
      }
    }

    cam.lastSnapshotAt = nowIso();
    const log = appendLog(
      'Câmeras',
      snapshotMode,
      `Snapshot capturado de ${cam.name}`,
      `${cam.resolution} · ${cam.lastSnapshotAt}`,
    );
    broadcastStateUpdate(log);
    res.json(cam);
  });

  app.post('/api/cameras', async (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const room = String(body.room || 'Área Externa').trim();
    const rtspUrl = String(body.rtspUrl || '').trim();
    const streamMode = ['snapshot', 'hls', 'webrtc'].includes(body.streamMode)
      ? (body.streamMode as CameraDevice['streamMode'])
      : 'hls';
    const resolution = String(body.resolution || '1920×1080').trim();

    if (!name || !rtspUrl) {
      res.status(400).json({error: 'Nome e URL RTSP são obrigatórios'});
      return;
    }

    const id = createId('cam');
    let imageUrl = '/src/assets/images/cam_entrada_garagem_1797552185555.jpg';
    if (isValidRtspUrl(rtspUrl) && !rtspUrl.includes('****')) {
      try {
        imageUrl = await captureRtspSnapshot(id, rtspUrl);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'erro ffmpeg';
        appendLog('Câmeras', 'FFmpeg', `Snapshot inicial falhou para ${name}`, reason);
      }
    }

    const cam: CameraDevice = {
      id,
      name,
      room,
      rtspUrl,
      streamMode,
      hlsPath: `/streams/${id}/index.m3u8`,
      resolution,
      fps: 24,
      motionDetection: Boolean(body.motionDetection),
      recording: Boolean(body.recording),
      online: true,
      imageUrl,
      lastSnapshotAt: nowIso(),
    };

    hubState.cameras.push(cam);
    const log = appendLog('Câmeras', streamMode.toUpperCase(), `Nova câmera "${name}" cadastrada`, rtspUrl);
    broadcastStateUpdate(log);
    res.status(201).json(cam);
  });

  app.delete('/api/cameras/:id', (req, res) => {
    const idx = hubState.cameras.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const [removed] = hubState.cameras.splice(idx, 1);
    const log = appendLog('Câmeras', removed.streamMode.toUpperCase(), `Câmera "${removed.name}" removida`, removed.id);
    broadcastStateUpdate(log);
    res.json({deleted: removed.id});
  });

  // Routines engine (APScheduler + rules.json)
  app.post('/api/routines', (req, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({error: 'Nome da rotina é obrigatório'});
      return;
    }
    const routine: RoutineRule = {
      id: createId('rotina'),
      name,
      description: String(body.description || '').trim() || 'Regra local automatizada',
      enabled: body.enabled !== false,
      triggerType: ['cron', 'manual', 'event'].includes(body.triggerType) ? body.triggerType : 'cron',
      cronTime: String(body.cronTime || '19:00'),
      days: Array.isArray(body.days) ? body.days : ['seg', 'ter', 'qua', 'qui', 'sex'],
      eventCondition: typeof body.eventCondition === 'string' ? body.eventCondition : undefined,
      actions: Array.isArray(body.actions) ? body.actions : [],
      lastRunAt: null,
      runCount: 0,
    };
    hubState.routines.push(routine);
    const log = appendLog(
      'Rotinas',
      'rules.json',
      `Nova rotina "${routine.name}" salva em rules.json`,
      `${routine.triggerType} · ${routine.cronTime}`,
    );
    broadcastStateUpdate(log);
    res.status(201).json(routine);
  });

  app.patch('/api/routines/:id', (req, res) => {
    const routine = hubState.routines.find((r) => r.id === req.params.id);
    if (!routine) {
      res.status(404).json({error: 'Rotina não encontrada'});
      return;
    }
    const body = req.body ?? {};
    if (typeof body.enabled === 'boolean') routine.enabled = body.enabled;
    if (typeof body.name === 'string' && body.name.trim()) routine.name = body.name.trim();
    if (typeof body.description === 'string') routine.description = body.description;
    if (typeof body.cronTime === 'string') routine.cronTime = body.cronTime;
    if (Array.isArray(body.days)) routine.days = body.days;
    if (Array.isArray(body.actions)) routine.actions = body.actions;

    const log = appendLog(
      'Rotinas',
      'APScheduler',
      `Rotina "${routine.name}" ${routine.enabled ? 'ativada' : 'pausada'}`,
      `cron=${routine.cronTime}`,
    );
    broadcastStateUpdate(log);
    res.json(routine);
  });

  app.delete('/api/routines/:id', (req, res) => {
    const idx = hubState.routines.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Rotina não encontrada'});
      return;
    }
    const [removed] = hubState.routines.splice(idx, 1);
    const log = appendLog('Rotinas', 'rules.json', `Rotina "${removed.name}" removida`, removed.id);
    broadcastStateUpdate(log);
    res.json({deleted: removed.id});
  });

  app.post('/api/routines/:id/run', (req, res) => {
    const executed = executeRoutineById(req.params.id, 'manual');
    if (!executed) {
      res.status(404).json({error: 'Rotina não encontrada'});
      return;
    }
    res.json({executed, state: hubState});
  });

  // Frontend serving (Vite dev middleware or static dist/)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({server: httpServer, path: '/ws'});

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    ws.send(JSON.stringify({type: 'state:init', data: {state: hubState}, timestamp: nowIso()}));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {type?: string; id?: string; payload?: Record<string, unknown>};
        if (msg.type === 'climate:command' && msg.id) {
          applyClimateCommand(msg.id, msg.payload ?? {});
        } else if (msg.type === 'lighting:command' && msg.id) {
          applyLightingCommand(msg.id, msg.payload ?? {});
        } else if (msg.type === 'media:command' && msg.id) {
          applyMediaCommand(msg.id, msg.payload ?? {});
        } else if (msg.type === 'routine:run' && msg.id) {
          executeRoutineById(msg.id, 'manual');
        } else if (msg.type === 'ping') {
          ws.send(JSON.stringify({type: 'pong', timestamp: nowIso()}));
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
    });
  });

  setInterval(runSchedulerTick, 15000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`DomusHub Local Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
