import 'dotenv/config';
import {execFile, spawn, type ChildProcess} from 'child_process';
import crypto from 'crypto';
import dgram from 'dgram';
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
  CameraRecordingHealth,
  CameraStorageUsage,
  ClimateDevice,
  ClimateScanResult,
  DetectedStorageDisk,
  EmapCameraPin,
  EmapFloor,
  HubLogEntry,
  HubModuleCategory,
  HubState,
  LightingDevice,
  MediaDevice,
  MosaicLayout,
  MosaicPlan,
  MotionCategory,
  MotionDetectionObject,
  MotionEvent,
  MotionSensitivity,
  PtzAction,
  RecordingItem,
  RecordingProbeResponse,
  RoutineRule,
  SmartThingsDeviceDetails,
  StorageConfig,
  StorageDiskStatus,
} from './src/types/hub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const EMAPS_DIR = path.join(DATA_DIR, 'emaps');
const MOTION_SNAPSHOTS_DIR = path.join(DATA_DIR, 'motion-snapshots');
const MOTION_EVENTS_FILE = path.join(DATA_DIR, 'motion_events.json');
const STREAMS_DIR = path.resolve(__dirname, 'streams');
const DEFAULT_RECORDINGS_DIR = path.resolve(__dirname, 'recordings');
const STATE_FILE = path.join(DATA_DIR, 'hub_state.json');
const STATE_BACKUP_FILE = path.join(DATA_DIR, 'hub_state.backup.json');
const RULES_FILE = path.join(DATA_DIR, 'rules.json');
const BYTES_PER_GB = 1024 ** 3;
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.ts', '.avi', '.mov']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg']);
const RECORDING_EXTS = new Set([...VIDEO_EXTS, ...IMAGE_EXTS]);
const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.ts': 'video/mp2t',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
const FORBIDDEN_RECORDING_DIRS = new Set(['/', '/etc', '/usr', '/bin', '/sbin', '/var', '/boot', '/lib', '/proc', '/sys', '/dev', '/home', '/root']);

if (!fs.existsSync(STREAMS_DIR)) {
  fs.mkdirSync(STREAMS_DIR, {recursive: true});
}
if (!fs.existsSync(DEFAULT_RECORDINGS_DIR)) {
  fs.mkdirSync(DEFAULT_RECORDINGS_DIR, {recursive: true});
}

function createDefaultStorageConfig(): StorageConfig {
  return {
    recordingsDir: DEFAULT_RECORDINGS_DIR,
    totalQuotaGb: 120,
    autoCleanup: true,
    segmentMinutes: 15,
    cleanupIntervalMinutes: 5,
    lastCleanupAt: null,
    lastFreedBytes: 0,
  };
}

function safeCameraFolderName(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

interface RecordingFileInfo {
  fullPath: string;
  size: number;
  mtimeMs: number;
  cameraId: string;
}

function collectRecordingFiles(dir: string, cameraId: string): RecordingFileInfo[] {
  const results: RecordingFileInfo[] = [];
  if (!fs.existsSync(dir)) return results;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, {withFileTypes: true});
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRecordingFiles(fullPath, cameraId));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!RECORDING_EXTS.has(ext)) continue;
      try {
        const stat = fs.statSync(fullPath);
        results.push({fullPath, size: stat.size, mtimeMs: stat.mtimeMs, cameraId});
      } catch {
        // ignore unreadable file
      }
    }
  }
  return results;
}

function getStorageDiskStatus(): StorageDiskStatus {
  const cfg = hubState.storageConfig;
  const resolvedDir = path.resolve(cfg.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const dirExists = fs.existsSync(resolvedDir);

  let totalBytes = 0;
  let freeBytes = 0;
  let diskUsedBytes = 0;
  const statTarget = dirExists ? resolvedDir : __dirname;
  try {
    const stats = fs.statfsSync(statTarget);
    totalBytes = Number(stats.blocks) * Number(stats.bsize);
    freeBytes = Number(stats.bavail) * Number(stats.bsize);
    diskUsedBytes = Math.max(0, totalBytes - freeBytes);
  } catch {
    // ignore statfs failure on virtual filesystems
  }

  let recordingsUsedBytes = 0;
  let totalAllocatedGb = 0;
  const perCamera: CameraStorageUsage[] = hubState.cameras.map((cam) => {
    const safeId = safeCameraFolderName(cam.id);
    const camDir = path.join(resolvedDir, safeId);
    const files = collectRecordingFiles(camDir, cam.id);
    const usedBytes = files.reduce((sum, f) => sum + f.size, 0);
    const oldest = files.length > 0 ? Math.min(...files.map((f) => f.mtimeMs)) : null;
    const quotaGb = Number(cam.quotaGb ?? 20);
    const retentionDays = Number(cam.retentionDays ?? 7);
    const loopRecording = cam.loopRecording !== false;

    recordingsUsedBytes += usedBytes;
    totalAllocatedGb += quotaGb;

    return {
      cameraId: cam.id,
      name: cam.name,
      room: cam.room,
      recording: cam.recording,
      quotaGb,
      retentionDays,
      loopRecording,
      usedBytes,
      fileCount: files.length,
      oldestFileAt: oldest ? new Date(oldest).toISOString() : null,
    };
  });

  return {
    recordingsDir: resolvedDir,
    dirExists,
    totalBytes,
    freeBytes,
    diskUsedBytes,
    recordingsUsedBytes,
    totalAllocatedGb: Number(totalAllocatedGb.toFixed(1)),
    perCamera,
  };
}

interface LsblkNode {
  name?: string;
  path?: string;
  size?: number | string;
  fstype?: string | null;
  label?: string | null;
  mountpoint?: string | null;
  model?: string | null;
  type?: string;
  tran?: string | null;
  rm?: boolean | number;
  ro?: boolean | number;
  children?: LsblkNode[];
}

const IGNORED_MOUNT_PREFIXES = ['/boot', '/snap/', '/dev', '/proc', '/sys', '/run'];

function isWritableDir(target: string): boolean {
  try {
    fs.accessSync(target, fs.constants.W_OK | fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function buildMountHint(node: LsblkNode, devPath: string, hasFs: boolean): string {
  const safeName = (node.name || 'disco').replace(/[^a-zA-Z0-9_-]/g, '');
  const targetMount = `/mnt/domushub-${safeName}`;
  if (!hasFs) {
    return `sudo mkfs.ext4 -L domushub ${devPath} && sudo mkdir -p ${targetMount} && sudo mount ${devPath} ${targetMount} && sudo chown -R $USER:$USER ${targetMount}`;
  }
  return `sudo mkdir -p ${targetMount} && sudo mount ${devPath} ${targetMount} && sudo chown -R $USER:$USER ${targetMount}`;
}

const DISK_HELPER_PATH = '/usr/local/sbin/domushub-disk-helper';
const DISK_HELPER_SETUP_CMD = 'cd ~/domushub-app && sudo bash scripts/setup-disk-helper.sh';
const ALLOWED_DEV_PATH_RE = /^\/dev\/(sd[a-z][0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?|hd[a-z][0-9]*|vd[a-z][0-9]*|mmcblk[0-9]+p[0-9]+)$/;

function getServiceUsername(): string {
  try {
    const info = os.userInfo();
    if (info.username && /^[a-z_][a-z0-9_-]{0,31}$/.test(info.username)) {
      return info.username;
    }
  } catch {
    // ignore
  }
  const envUser = process.env.USER || '';
  return /^[a-z_][a-z0-9_-]{0,31}$/.test(envUser) ? envUser : '';
}

function isDiskHelperReady(): Promise<boolean> {
  if (!fs.existsSync(DISK_HELPER_PATH)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    execFile('sudo', ['-n', '-l', DISK_HELPER_PATH], {timeout: 3000}, (err, stdout) => {
      if (err) {
        resolve(false);
        return;
      }
      resolve(String(stdout || '').includes(DISK_HELPER_PATH));
    });
  });
}

interface DiskHelperResult {
  ok: boolean;
  error?: string;
  devicePath?: string;
  mountpoint?: string;
  recordingsDir?: string;
  fstype?: string;
  label?: string;
  persistent?: boolean;
}

function runDiskHelper(args: string[], timeoutMs = 15000): Promise<DiskHelperResult> {
  return new Promise((resolve) => {
    execFile('sudo', ['-n', DISK_HELPER_PATH, ...args], {timeout: timeoutMs}, (err, stdout, stderr) => {
      const rawOut = String(stdout || '').trim();
      const lines = rawOut ? rawOut.split(/\r?\n/) : [];
      const lastLine = lines.length > 0 ? lines[lines.length - 1] : '';
      try {
        const parsed = JSON.parse(lastLine) as DiskHelperResult;
        if (parsed && typeof parsed.ok === 'boolean') {
          resolve(parsed);
          return;
        }
      } catch {
        // fallback error parsing below
      }
      const fallbackErr =
        String(stderr || '').trim() ||
        (err ? err.message : '') ||
        'Falha ao executar o helper de discos no servidor.';
      resolve({ok: false, error: fallbackErr});
    });
  });
}

function probeWritableDir(targetDir: string): boolean {
  try {
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, {recursive: true});
    }
    const probeFile = path.join(targetDir, `.domushub-write-test-${Date.now()}`);
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

function activateRecordingDirectory(
  nextDir: string,
  totalBytes: number,
  autoAdjustQuota: boolean,
  logTitle: string,
): {config: StorageConfig; disk: StorageDiskStatus; log: HubLogEntry} {
  const cfg = hubState.storageConfig;
  const prevDir = cfg.recordingsDir;
  cfg.recordingsDir = nextDir;

  if (autoAdjustQuota && totalBytes > 0) {
    const availableGb = Math.floor((totalBytes * 0.85) / BYTES_PER_GB);
    if (availableGb >= 1) {
      cfg.totalQuotaGb = availableGb;
    }
  }

  if (prevDir !== nextDir) {
    stopAllRecorders();
    for (const cam of hubState.cameras) {
      syncCameraRecorder(cam);
    }
  }

  const log = appendLog('Armazenamento', 'Disco', logTitle, `${nextDir} · cota=${cfg.totalQuotaGb} GB`);
  broadcastStateUpdate(log);
  return {config: cfg, disk: getStorageDiskStatus(), log};
}

function buildFallbackCurrentDisk(currentDir: string): DetectedStorageDisk {
  let totalBytes = 0;
  let freeBytes = 0;
  const checkPath = fs.existsSync(currentDir) ? currentDir : path.dirname(currentDir);
  try {
    const stat = fs.statfsSync(checkPath);
    totalBytes = Number(stat.blocks) * Number(stat.bsize);
    freeBytes = Number(stat.bavail) * Number(stat.bsize);
  } catch {
    // ignore
  }
  return {
    id: 'current-fs',
    name: 'Sistema atual',
    devicePath: '/',
    model: 'Disco principal do servidor',
    label: '',
    fstype: 'auto',
    transport: '',
    removable: false,
    readonly: false,
    type: 'part',
    mounted: true,
    mountpoint: '/',
    suggestedDir: DEFAULT_RECORDINGS_DIR,
    totalBytes,
    freeBytes,
    usedBytes: Math.max(0, totalBytes - freeBytes),
    writable: isWritableDir(checkPath),
    isSystemRoot: true,
    isCurrent: true,
    hasFilesystem: true,
    canFormat: false,
    needsPermission: false,
    mountHint: null,
  };
}

function detectServerStorageDisks(): Promise<DetectedStorageDisk[]> {
  const currentDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);

  return new Promise((resolve) => {
    execFile(
      'lsblk',
      ['-J', '-b', '-o', 'NAME,PATH,SIZE,FSTYPE,LABEL,MOUNTPOINT,MODEL,TYPE,TRAN,RM,RO'],
      {timeout: 5000},
      (err, stdout) => {
        if (err || !stdout) {
          resolve([buildFallbackCurrentDisk(currentDir)]);
          return;
        }

        const results: DetectedStorageDisk[] = [];
        try {
          const parsed = JSON.parse(stdout) as {blockdevices?: LsblkNode[]};
          const visit = (node: LsblkNode, parentModel: string, parentTran: string, parentRm: boolean) => {
            const nodeType = String(node.type || '').toLowerCase();
            if (nodeType === 'loop' || nodeType === 'ram' || nodeType === 'rom' || nodeType === 'zram') {
              return;
            }
            const model = String(node.model || parentModel || '').trim();
            const tran = String(node.tran || parentTran || '').trim().toUpperCase();
            const removable = Boolean(node.rm) || parentRm;
            const children = Array.isArray(node.children) ? node.children : [];

            if (children.length > 0) {
              for (const child of children) {
                visit(child, model, tran, removable);
              }
              return;
            }

            const fstype = String(node.fstype || '').trim();
            if (fstype.toLowerCase() === 'swap' || fstype.toLowerCase() === 'squashfs') {
              return;
            }

            const devPath = String(node.path || `/dev/${node.name || ''}`);
            const sizeBytes = Number(node.size) || 0;
            const mountpoint = node.mountpoint ? String(node.mountpoint) : null;
            const mounted = Boolean(mountpoint);

            if (
              mountpoint &&
              IGNORED_MOUNT_PREFIXES.some((prefix) => mountpoint === prefix || mountpoint.startsWith(prefix))
            ) {
              return;
            }

            if (sizeBytes > 0 && sizeBytes < 256 * 1024 * 1024) {
              return;
            }

            let totalBytes = sizeBytes;
            let freeBytes = 0;
            let usedBytes = 0;
            let writable = false;
            const isSystemRoot = mountpoint === '/';
            let isCurrent = false;
            let suggestedDir: string | null = null;
            let mountHint: string | null = null;

            if (mounted && mountpoint) {
              try {
                const stat = fs.statfsSync(mountpoint);
                totalBytes = Number(stat.blocks) * Number(stat.bsize);
                freeBytes = Number(stat.bavail) * Number(stat.bsize);
                usedBytes = Math.max(0, totalBytes - freeBytes);
              } catch {
                // keep lsblk size
              }
              writable = !Boolean(node.ro) && isWritableDir(mountpoint);
              suggestedDir = isSystemRoot ? DEFAULT_RECORDINGS_DIR : path.join(mountpoint, 'domushub-recordings');
              if (isSystemRoot) {
                isCurrent =
                  currentDir === DEFAULT_RECORDINGS_DIR ||
                  !results.some((r) => r.isCurrent);
              } else {
                isCurrent = currentDir === mountpoint || currentDir.startsWith(mountpoint + path.sep);
              }
              if (!writable && !Boolean(node.ro)) {
                mountHint = `sudo mkdir -p "${suggestedDir}" && sudo chown -R $USER:$USER "${suggestedDir}"`;
              }
            } else {
              mountHint = buildMountHint(node, devPath, Boolean(fstype));
            }

            const hasFilesystem = Boolean(fstype);
            const canFormat = !mounted && !Boolean(node.ro) && ALLOWED_DEV_PATH_RE.test(devPath);
            const needsPermission = mounted && !Boolean(node.ro) && !writable && !isSystemRoot;

            results.push({
              id: devPath.replace(/[^a-zA-Z0-9_-]/g, '_'),
              name: String(node.name || devPath),
              devicePath: devPath,
              model: model || (removable ? 'Unidade Externa USB' : 'Disco Interno'),
              label: String(node.label || '').trim(),
              fstype: fstype || 'não formatado',
              transport: tran || (removable ? 'USB' : ''),
              removable,
              readonly: Boolean(node.ro),
              type: nodeType || 'part',
              mounted,
              mountpoint,
              suggestedDir,
              totalBytes,
              freeBytes,
              usedBytes,
              writable,
              isSystemRoot,
              isCurrent,
              hasFilesystem,
              canFormat,
              needsPermission,
              mountHint,
            });
          };

          for (const dev of parsed.blockdevices ?? []) {
            visit(dev, '', '', false);
          }

          const matchedNonRoot = results.filter((d) => !d.isSystemRoot && d.isCurrent);
          if (matchedNonRoot.length > 0) {
            let best = matchedNonRoot[0];
            for (const cand of matchedNonRoot) {
              if ((cand.mountpoint?.length ?? 0) > (best.mountpoint?.length ?? 0)) {
                best = cand;
              }
            }
            for (const d of results) {
              d.isCurrent = d === best;
            }
          } else {
            for (const d of results) {
              d.isCurrent = d.isSystemRoot;
            }
          }
        } catch {
          // ignore parse error
        }

        if (results.length === 0) {
          resolve([buildFallbackCurrentDisk(currentDir)]);
          return;
        }
        resolve(results);
      },
    );
  });
}

function formatBytes(bytes: number): string {
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function enforceStorageQuotas(trigger: 'auto' | 'manual'): {
  freedBytes: number;
  deletedFiles: number;
  status: StorageDiskStatus;
} {
  const cfg = hubState.storageConfig;
  const resolvedDir = path.resolve(cfg.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const nowMs = Date.now();
  const activeGuardMs = 120_000;
  let freedBytes = 0;
  let deletedFiles = 0;
  let emergencyCleaned = 0;

  const isActiveFile = (file: RecordingFileInfo): boolean => nowMs - file.mtimeMs < activeGuardMs;

  const deleteFileSafe = (file: RecordingFileInfo): boolean => {
    const normFile = path.resolve(file.fullPath);
    if (!normFile.startsWith(resolvedDir + path.sep)) return false;
    try {
      fs.unlinkSync(normFile);
      freedBytes += file.size;
      deletedFiles += 1;
      return true;
    } catch {
      return false;
    }
  };

  const remainingLoopFiles: RecordingFileInfo[] = [];
  const activeCamFolders = new Set<string>();
  let totalUsedBytes = 0;

  // 1. Per-camera retention days and individual loop quota (FIFO oldest-first)
  for (const cam of hubState.cameras) {
    const safeId = safeCameraFolderName(cam.id);
    activeCamFolders.add(safeId);
    const camDir = path.join(resolvedDir, safeId);
    const files = collectRecordingFiles(camDir, cam.id).sort((a, b) => a.mtimeMs - b.mtimeMs);
    let camUsed = files.reduce((sum, f) => sum + f.size, 0);
    const quotaBytes = Math.max(1, Number(cam.quotaGb ?? 20)) * BYTES_PER_GB;
    const retentionMs = Math.max(1, Number(cam.retentionDays ?? 7)) * 86400 * 1000;
    const loopEnabled = cam.loopRecording !== false;

    for (const file of files) {
      if (isActiveFile(file)) {
        continue;
      }
      const expired = loopEnabled && nowMs - file.mtimeMs > retentionMs;
      const overQuota = loopEnabled && camUsed > quotaBytes;
      if (expired || overQuota) {
        if (deleteFileSafe(file)) {
          camUsed -= file.size;
          continue;
        }
      }
      if (loopEnabled) {
        remainingLoopFiles.push(file);
      }
    }
    totalUsedBytes += Math.max(0, camUsed);
  }

  // Coleta também pastas órfãs (de câmeras removidas) para o pool de proteção contra disco cheio
  const orphanFiles: RecordingFileInfo[] = [];
  if (fs.existsSync(resolvedDir)) {
    try {
      const entries = fs.readdirSync(resolvedDir, {withFileTypes: true});
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (activeCamFolders.has(entry.name)) continue;
        const folderPath = path.join(resolvedDir, entry.name);
        for (const f of collectRecordingFiles(folderPath, entry.name)) {
          if (!isActiveFile(f)) orphanFiles.push(f);
        }
      }
    } catch {
      // ignore unreadable recordings root
    }
  }

  // 2. Global loop quota across all cameras with loop enabled
  const globalQuotaBytes = Math.max(1, Number(cfg.totalQuotaGb || 120)) * BYTES_PER_GB;
  if (totalUsedBytes > globalQuotaBytes) {
    remainingLoopFiles.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const file of remainingLoopFiles) {
      if (totalUsedBytes <= globalQuotaBytes) break;
      if (deleteFileSafe(file)) {
        totalUsedBytes -= file.size;
      }
    }
  }

  // 3. Real free-disk-space safety guard (protege contra disco cheio mesmo se totalQuotaGb > disco físico)
  let totalDiskBytes = 0;
  let freeDiskBytes = 0;
  const statTarget = fs.existsSync(resolvedDir) ? resolvedDir : __dirname;
  try {
    const stats = fs.statfsSync(statTarget);
    totalDiskBytes = Number(stats.blocks) * Number(stats.bsize);
    freeDiskBytes = Number(stats.bavail) * Number(stats.bsize);
  } catch {
    // ignore statfs failure
  }

  const rawMinFree = Math.round(totalDiskBytes * 0.08);
  const minFreeBytes =
    totalDiskBytes > 0
      ? Math.min(totalDiskBytes * 0.25, Math.min(10 * BYTES_PER_GB, Math.max(2 * BYTES_PER_GB, rawMinFree)))
      : 0;

  if (minFreeBytes > 0 && freeDiskBytes < minFreeBytes) {
    const emergencyPool = [
      ...orphanFiles,
      ...remainingLoopFiles.filter((f) => fs.existsSync(f.fullPath)),
    ].sort((a, b) => a.mtimeMs - b.mtimeMs);

    for (const file of emergencyPool) {
      if (freeDiskBytes >= minFreeBytes) break;
      if (deleteFileSafe(file)) {
        freeDiskBytes += file.size;
        emergencyCleaned += 1;
      }
    }
  }

  if (trigger === 'manual' || deletedFiles > 0) {
    cfg.lastCleanupAt = nowIso();
    cfg.lastFreedBytes = freedBytes;
    const extra =
      emergencyCleaned > 0
        ? ` · reserva de espaço livre (${formatBytes(minFreeBytes)})`
        : '';
    const log = appendLog(
      'Armazenamento',
      trigger === 'manual' ? 'Loop Manual' : emergencyCleaned > 0 ? 'Proteção de Disco' : 'Loop Automático',
      `Limpeza FIFO concluída: ${deletedFiles} arquivo(s) removido(s) (${formatBytes(freedBytes)})`,
      `${resolvedDir} · cota global ${cfg.totalQuotaGb} GB${extra}`,
    );
    broadcastStateUpdate(log);
  }

  return {freedBytes, deletedFiles, status: getStorageDiskStatus()};
}

function formatDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeDownloadFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_').slice(0, 140) || 'gravacao.mp4';
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

function resolveSafeRecordingPath(
  cameraId: string,
  relativePath: string,
): {fullPath: string; camDir: string; safeId: string; ext: string; fileName: string} | null {
  const safeId = safeCameraFolderName(cameraId);
  if (!safeId || !relativePath || relativePath.includes('\0')) return null;
  if (path.isAbsolute(relativePath)) return null;

  const baseDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const camDir = path.resolve(baseDir, safeId);
  if (!camDir.startsWith(baseDir + path.sep)) return null;

  const fullPath = path.resolve(camDir, relativePath);
  if (!fullPath.startsWith(camDir + path.sep)) return null;

  const ext = path.extname(fullPath).toLowerCase();
  if (!RECORDING_EXTS.has(ext)) return null;

  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  return {fullPath, camDir, safeId, ext, fileName: path.basename(fullPath)};
}

function probeMediaFile(fullPath: string): Promise<RecordingProbeResponse> {
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_entries',
        'format=duration:stream=codec_name,codec_type,width,height',
        fullPath,
      ],
      {timeout: 6000},
      (err, stdout) => {
        if (err || !stdout) {
          resolve({durationSeconds: null, width: null, height: null, codec: null});
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            format?: {duration?: string};
            streams?: Array<{codec_type?: string; codec_name?: string; width?: number; height?: number}>;
          };
          const rawDur = Number(parsed.format?.duration);
          const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
          resolve({
            durationSeconds: Number.isFinite(rawDur) && rawDur > 0 ? Number(rawDur.toFixed(2)) : null,
            width: typeof videoStream?.width === 'number' ? videoStream.width : null,
            height: typeof videoStream?.height === 'number' ? videoStream.height : null,
            codec: typeof videoStream?.codec_name === 'string' ? videoStream.codec_name : null,
          });
        } catch {
          resolve({durationSeconds: null, width: null, height: null, codec: null});
        }
      },
    );
  });
}

function runFfmpegExec(args: string[], timeoutMs = 120000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, {timeout: timeoutMs}, (err, _stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.trim().split('\n').pop() || err.message));
        return;
      }
      resolve();
    });
  });
}

async function createTrimmedClip(
  inputPath: string,
  outputPath: string,
  startSeconds: number,
  durationSeconds: number,
): Promise<void> {
  const startArg = startSeconds.toFixed(2);
  const durArg = durationSeconds.toFixed(2);
  try {
    await runFfmpegExec([
      '-y',
      '-ss',
      startArg,
      '-i',
      inputPath,
      '-t',
      durArg,
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  } catch {
    await runFfmpegExec([
      '-y',
      '-ss',
      startArg,
      '-i',
      inputPath,
      '-t',
      durArg,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  }
}

async function createConcatenatedClip(
  segmentPaths: string[],
  listFilePath: string,
  outputPath: string,
  trimStartSeconds: number | null,
  trimDurationSeconds: number | null,
): Promise<void> {
  const lines = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(listFilePath, lines.join('\n'), 'utf-8');

  const trimArgs: string[] = [];
  if (trimStartSeconds !== null && trimStartSeconds > 0) {
    trimArgs.push('-ss', trimStartSeconds.toFixed(2));
  }
  if (trimDurationSeconds !== null && trimDurationSeconds > 0) {
    trimArgs.push('-t', trimDurationSeconds.toFixed(2));
  }

  try {
    await runFfmpegExec([
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFilePath,
      ...trimArgs,
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  } catch {
    await runFfmpegExec([
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFilePath,
      ...trimArgs,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
  }
}

function listAllRecordings(filters?: {
  cameraId?: string;
  date?: string;
  type?: string;
  search?: string;
}): {
  recordingsDir: string;
  totalCount: number;
  totalBytes: number;
  dates: string[];
  daySummary: Record<string, {videoCount: number; imageCount: number; totalBytes: number}>;
  cameras: Array<{cameraId: string; name: string; room: string; fileCount: number}>;
  items: RecordingItem[];
} {
  const resolvedDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const dateSet = new Set<string>();
  const camCounts: Array<{cameraId: string; name: string; room: string; fileCount: number}> = [];
  const allItems: Array<RecordingItem & {mtimeMs: number}> = [];

  for (const cam of hubState.cameras) {
    const safeId = safeCameraFolderName(cam.id);
    const camDir = path.join(resolvedDir, safeId);
    const files = collectRecordingFiles(camDir, cam.id);
    camCounts.push({
      cameraId: cam.id,
      name: cam.name,
      room: cam.room,
      fileCount: files.length,
    });

    for (const file of files) {
      const ext = path.extname(file.fullPath).toLowerCase();
      const relPath = path.relative(camDir, file.fullPath).split(path.sep).join('/');
      const fileName = path.basename(file.fullPath);
      const dateKey = formatDateKey(file.mtimeMs);
      dateSet.add(dateKey);

      allItems.push({
        id: `${cam.id}::${relPath}`,
        cameraId: cam.id,
        cameraName: cam.name,
        room: cam.room,
        fileName,
        relativePath: relPath,
        sizeBytes: file.size,
        modifiedAt: new Date(file.mtimeMs).toISOString(),
        dateKey,
        extension: ext,
        isVideo: VIDEO_EXTS.has(ext),
        isImage: IMAGE_EXTS.has(ext),
        mtimeMs: file.mtimeMs,
      });
    }
  }

  // Per-day summary respects cameraFilter (and typeFilter) but NOT dateFilter/search,
  // so every day in the calendar stays accurately highlighted while browsing a specific day.
  const daySummary: Record<string, {videoCount: number; imageCount: number; totalBytes: number}> = {};
  for (const item of allItems) {
    if (filters?.cameraId && filters.cameraId !== 'all' && item.cameraId !== filters.cameraId) {
      continue;
    }
    if (filters?.type === 'video' && !item.isVideo) continue;
    if (filters?.type === 'image' && !item.isImage) continue;
    const entry = daySummary[item.dateKey] ?? {videoCount: 0, imageCount: 0, totalBytes: 0};
    if (item.isVideo) entry.videoCount += 1;
    else if (item.isImage) entry.imageCount += 1;
    entry.totalBytes += item.sizeBytes;
    daySummary[item.dateKey] = entry;
  }

  const searchLower = filters?.search?.trim().toLowerCase() ?? '';
  const filtered = allItems
    .filter((item) => {
      if (filters?.cameraId && filters.cameraId !== 'all' && item.cameraId !== filters.cameraId) {
        return false;
      }
      if (filters?.date && filters.date !== 'all' && item.dateKey !== filters.date) {
        return false;
      }
      if (filters?.type === 'video' && !item.isVideo) return false;
      if (filters?.type === 'image' && !item.isImage) return false;
      if (
        searchLower &&
        !item.fileName.toLowerCase().includes(searchLower) &&
        !item.cameraName.toLowerCase().includes(searchLower) &&
        !item.relativePath.toLowerCase().includes(searchLower)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const totalBytes = filtered.reduce((sum, item) => sum + item.sizeBytes, 0);
  const items: RecordingItem[] = filtered.map(({mtimeMs: _mtime, ...rest}) => rest);

  return {
    recordingsDir: resolvedDir,
    totalCount: items.length,
    totalBytes,
    dates: Array.from(dateSet).sort((a, b) => b.localeCompare(a)),
    daySummary,
    cameras: camCounts,
    items,
  };
}

// Gerenciador 24/7 de gravação contínua em segmentos via FFmpeg (auto-reconexão + watchdog)
interface RecorderMeta {
  startedAt: number;
  lastSize: number;
  lastMtimeMs: number;
  lastGrowthAt: number;
  retries: number;
  transport: 'tcp' | 'udp';
  stderrTail: string;
  restartTimer: NodeJS.Timeout | null;
}

const activeRecorders = new Map<string, ChildProcess>();
const recorderMetas = new Map<string, RecorderMeta>();

function clearRecorderTimer(camId: string): void {
  const meta = recorderMetas.get(camId);
  if (meta?.restartTimer) {
    clearTimeout(meta.restartTimer);
    meta.restartTimer = null;
  }
}

function stopCameraRecorder(camId: string): void {
  clearRecorderTimer(camId);
  const proc = activeRecorders.get(camId);
  if (proc) {
    activeRecorders.delete(camId);
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  recorderMetas.delete(camId);
}

let isShuttingDown = false;

function stopAllRecorders(): void {
  for (const camId of new Set([...activeRecorders.keys(), ...recorderMetas.keys()])) {
    stopCameraRecorder(camId);
  }
}

async function stopAllRecordersGracefully(timeoutMs = 3500): Promise<void> {
  isShuttingDown = true;
  const procsToWait: Array<ReturnType<typeof spawn>> = [];
  for (const camId of new Set([...activeRecorders.keys(), ...recorderMetas.keys()])) {
    clearRecorderTimer(camId);
    const proc = activeRecorders.get(camId);
    if (proc) {
      activeRecorders.delete(camId);
      procsToWait.push(proc);
    }
    recorderMetas.delete(camId);
  }
  if (procsToWait.length === 0) return;

  await Promise.all(
    procsToWait.map(
      (proc) =>
        new Promise<void>((resolve) => {
          if (proc.exitCode !== null || proc.signalCode !== null) {
            resolve();
            return;
          }
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
            finish();
          }, timeoutMs);
          proc.once('exit', finish);
          proc.once('error', finish);
          try {
            proc.kill('SIGTERM');
          } catch {
            finish();
          }
        }),
    ),
  );
}

function decodeSafe(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

// Codifica caracteres especiais (ex.: @, #, :, espaço) apenas na credencial antes do ÚLTIMO '@'
function normalizeRtspUrl(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(rtsps?:\/\/)(.+)$/i.exec(trimmed);
  if (!match) return trimmed;
  const scheme = match[1];
  const rest = match[2];
  const slashIdx = rest.indexOf('/');
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const pathPart = slashIdx === -1 ? '' : rest.slice(slashIdx);
  const lastAt = authority.lastIndexOf('@');
  if (lastAt === -1) return trimmed;
  const userInfo = authority.slice(0, lastAt);
  const hostPort = authority.slice(lastAt + 1);
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    return `${scheme}${encodeURIComponent(decodeSafe(userInfo))}@${hostPort}${pathPart}`;
  }
  const user = userInfo.slice(0, colonIdx);
  const pass = userInfo.slice(colonIdx + 1);
  return `${scheme}${encodeURIComponent(decodeSafe(user))}:${encodeURIComponent(decodeSafe(pass))}@${hostPort}${pathPart}`;
}

function splitRtspUrl(raw: string): {
  scheme: string;
  user: string;
  pass: string | null;
  hostPort: string;
  pathPart: string;
} | null {
  const trimmed = raw.trim();
  const match = /^(rtsps?:\/\/)(.+)$/i.exec(trimmed);
  if (!match) return null;
  const scheme = match[1];
  const rest = match[2];
  const slashIdx = rest.indexOf('/');
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const pathPart = slashIdx === -1 ? '' : rest.slice(slashIdx);
  const lastAt = authority.lastIndexOf('@');
  if (lastAt === -1) return null;
  const userInfo = authority.slice(0, lastAt);
  const hostPort = authority.slice(lastAt + 1);
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    return {scheme, user: userInfo, pass: null, hostPort, pathPart};
  }
  return {
    scheme,
    user: userInfo.slice(0, colonIdx),
    pass: userInfo.slice(colonIdx + 1),
    hostPort,
    pathPart,
  };
}

function maskRtspUrl(raw: string): string {
  const parts = splitRtspUrl(raw);
  if (!parts || parts.pass === null) return raw;
  return `${parts.scheme}${parts.user}:****@${parts.hostPort}${parts.pathPart}`;
}

function maskRtspSecrets(text: string): string {
  return text.replace(/rtsps?:\/\/[^\s"'<>]+/gi, (url) => maskRtspUrl(url));
}

function mergeRtspUrlKeepingPassword(existingUrl: string, incomingUrl: string): string {
  const incoming = splitRtspUrl(incomingUrl);
  const existing = splitRtspUrl(existingUrl);
  if (!incoming || incoming.pass !== '****' || !existing || existing.pass === null || existing.pass === '****') {
    return incomingUrl.trim();
  }
  return `${incoming.scheme}${incoming.user}:${existing.pass}@${incoming.hostPort}${incoming.pathPart}`;
}

function isConfiguredRtspUrl(raw: string): boolean {
  return isValidRtspUrl(raw) && !raw.includes('****');
}

const lastCameraHealthSig = new Map<string, string>();

function getCameraHealthSnapshot(cam: CameraDevice): {
  online: boolean;
  recordingHealth: CameraRecordingHealth;
  lastRecordedAt: string | null;
  recordingError: string | null;
} {
  const now = Date.now();
  const configured = isConfiguredRtspUrl(cam.rtspUrl);
  if (!configured) {
    return {
      online: Boolean(cam.online),
      recordingHealth: cam.recording ? 'error' : 'paused',
      lastRecordedAt: null,
      recordingError: cam.recording ? 'URL RTSP não configurada' : null,
    };
  }

  const live = liveStreams.get(cam.id);
  const liveActive = Boolean(live && live.lastFrameAt > 0 && now - live.lastFrameAt < 15000);

  const proc = activeRecorders.get(cam.id);
  const meta = recorderMetas.get(cam.id);
  const lastWriteMs = meta && meta.lastMtimeMs > 0 ? meta.lastMtimeMs : 0;
  const lastGrowthMs = meta ? meta.lastGrowthAt : 0;
  const recordingGrowing = Boolean(proc && meta && meta.lastGrowthAt > 0 && now - meta.lastGrowthAt < 65000);
  const recordingRecentStart = Boolean(proc && meta && now - meta.startedAt < 25000);

  let recordingHealth: CameraRecordingHealth = 'paused';
  let recordingError: string | null = null;

  if (!cam.recording) {
    recordingHealth = 'paused';
  } else if (recordingGrowing) {
    recordingHealth = 'recording';
  } else if (recordingRecentStart) {
    recordingHealth = 'starting';
  } else if (proc && meta) {
    recordingHealth = 'stalled';
    recordingError = meta.stderrTail
      ? maskRtspSecrets(meta.stderrTail.split(/\r?\n/).filter(Boolean).pop() || '')
      : 'Sem gravar novos dados há mais de 65s';
  } else {
    recordingHealth = 'error';
    const rawErr = meta?.stderrTail || lastStreamErrors.get(cam.id) || '';
    recordingError = rawErr
      ? maskRtspSecrets(rawErr.split(/\r?\n/).filter(Boolean).pop() || '')
      : 'Gravador aguardando reconexão';
  }

  const online = liveActive || recordingGrowing;
  const lastRecordedAt = lastWriteMs > 0 ? new Date(lastWriteMs).toISOString() : lastGrowthMs > 0 && recordingGrowing ? new Date(lastGrowthMs).toISOString() : null;

  return {
    online,
    recordingHealth,
    lastRecordedAt,
    recordingError,
  };
}

function sanitizeCameraForClient(cam: CameraDevice): CameraDevice {
  const health = getCameraHealthSnapshot(cam);
  const lastEv = motionEvents.find((ev) => ev.cameraId === cam.id);
  return {
    ...cam,
    online: health.online,
    recordingHealth: health.recordingHealth,
    lastRecordedAt: health.lastRecordedAt,
    recordingError: health.recordingError,
    motionSensitivity: normalizeMotionSensitivity(cam.motionSensitivity),
    lastMotionAt: lastEv?.timestamp ?? cam.lastMotionAt ?? null,
    motionDetectorActive: motionDetectors.has(cam.id),
    rtspUrl: maskRtspUrl(cam.rtspUrl),
    hasCredentials: isConfiguredRtspUrl(cam.rtspUrl),
  };
}

function sanitizeStateForClient(state: HubState): HubState {
  return {
    ...state,
    cameras: state.cameras.map(sanitizeCameraForClient),
    motionEvents: motionEvents.slice(0, 120),
    logs: state.logs.map((entry) => ({
      ...entry,
      message: maskRtspSecrets(entry.message),
      payload: maskRtspSecrets(entry.payload),
    })),
  };
}

const VALID_MOSAIC_LAYOUTS = new Set<MosaicLayout>(['1x1', '2x2', '3x3', '4x4', '1+5']);
const MOSAIC_SLOT_COUNTS: Record<MosaicLayout, number> = {
  '1x1': 1,
  '2x2': 4,
  '3x3': 9,
  '4x4': 16,
  '1+5': 6,
};

const PTZ_CODE_MAP: Partial<Record<PtzAction, string>> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  leftUp: 'LeftUp',
  rightUp: 'RightUp',
  leftDown: 'LeftDown',
  rightDown: 'RightDown',
  zoomIn: 'ZoomTele',
  zoomOut: 'ZoomWide',
  focusNear: 'FocusNear',
  focusFar: 'FocusFar',
};

function md5Hex(input: string): string {
  return crypto.createHash('md5').update(input).digest('hex');
}

function parseDigestChallenge(header: string): Record<string, string> | null {
  if (!/^Digest\s+/i.test(header)) return null;
  const params: Record<string, string> = {};
  const regex = /(\w+)=(?:"([^"]*)"|([^\s,]+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(header.slice(7))) !== null) {
    params[match[1].toLowerCase()] = match[2] ?? match[3] ?? '';
  }
  return params.realm && params.nonce ? params : null;
}

function httpGetRaw(
  host: string,
  port: number,
  reqPath: string,
  headers: Record<string, string>,
  timeoutMs = 4000,
): Promise<{status: number; headers: http.IncomingHttpHeaders; body: string}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {host, port, path: reqPath, method: 'GET', headers, timeout: timeoutMs},
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on('end', () => {
          resolve({status: res.statusCode ?? 0, headers: res.headers, body});
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado ao comunicar com a câmera (HTTP PTZ)'));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

async function sendIntelbrasPtzCgi(
  host: string,
  port: number,
  user: string,
  pass: string,
  reqPath: string,
): Promise<{ok: boolean; status: number; body: string}> {
  const first = await httpGetRaw(host, port, reqPath, {});
  if (first.status >= 200 && first.status < 300) {
    return {ok: true, status: first.status, body: first.body.trim()};
  }
  if (first.status !== 401) {
    return {ok: false, status: first.status, body: first.body.trim()};
  }

  const wwwAuth = String(first.headers['www-authenticate'] ?? '');
  const digest = parseDigestChallenge(wwwAuth);
  if (digest) {
    const realm = digest.realm;
    const nonce = digest.nonce;
    const qop = digest.qop?.split(',')[0]?.trim();
    const ha1 = md5Hex(`${user}:${realm}:${pass}`);
    const ha2 = md5Hex(`GET:${reqPath}`);
    let authHeader: string;
    if (qop === 'auth') {
      const nc = '00000001';
      const cnonce = crypto.randomBytes(8).toString('hex');
      const response = md5Hex(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
      authHeader = `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${reqPath}", qop=${qop}, nc=${nc}, cnonce="${cnonce}", response="${response}"`;
    } else {
      const response = md5Hex(`${ha1}:${nonce}:${ha2}`);
      authHeader = `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${reqPath}", response="${response}"`;
    }
    const second = await httpGetRaw(host, port, reqPath, {Authorization: authHeader});
    return {
      ok: second.status >= 200 && second.status < 300,
      status: second.status,
      body: second.body.trim(),
    };
  }

  const basic = Buffer.from(`${user}:${pass}`).toString('base64');
  const second = await httpGetRaw(host, port, reqPath, {Authorization: `Basic ${basic}`});
  return {
    ok: second.status >= 200 && second.status < 300,
    status: second.status,
    body: second.body.trim(),
  };
}

function safeDecodeCred(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function createDefaultMosaicPlans(cameras: CameraDevice[]): MosaicPlan[] {
  const ids = cameras.map((c) => c.id);
  const pad = (list: string[], count: number): Array<string | null> =>
    Array.from({length: count}, (_, i) => list[i] ?? null);
  return [
    {
      id: 'mosaic-geral',
      name: 'Visão Geral',
      layout: '2x2',
      slots: pad(ids, 4),
      tourEnabled: true,
    },
    {
      id: 'mosaic-destaque',
      name: 'Destaque + Perímetro',
      layout: '1+5',
      slots: pad(ids, 6),
      tourEnabled: false,
    },
  ];
}

function createDefaultEmaps(cameras: CameraDevice[]): EmapFloor[] {
  const pins: EmapCameraPin[] = cameras.slice(0, 6).map((c, idx) => ({
    cameraId: c.id,
    x: 20 + (idx % 3) * 30,
    y: idx < 3 ? 32 : 70,
    angle: idx < 3 ? 90 : 270,
    fov: 65,
  }));
  return [
    {
      id: 'emap-principal',
      name: 'Planta Principal',
      imageUrl: null,
      pins,
    },
  ];
}

function ensureEmapsDir(): void {
  if (!fs.existsSync(EMAPS_DIR)) {
    fs.mkdirSync(EMAPS_DIR, {recursive: true});
  }
}

function deleteEmapImageFile(imageUrl: string | null | undefined): void {
  if (!imageUrl || !imageUrl.startsWith('/emaps/')) return;
  const filename = path.basename(imageUrl);
  const fullPath = path.join(EMAPS_DIR, filename);
  if (fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // ignore cleanup error
    }
  }
}

function getLatestCameraRecordingStat(camId: string): {size: number; mtimeMs: number} {
  const baseDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const camDir = path.join(baseDir, safeCameraFolderName(camId));
  if (!fs.existsSync(camDir)) return {size: 0, mtimeMs: 0};
  let latestMtime = 0;
  let latestSize = 0;
  try {
    for (const entry of fs.readdirSync(camDir)) {
      if (!entry.toLowerCase().endsWith('.mp4')) continue;
      const full = path.join(camDir, entry);
      const st = fs.statSync(full);
      if (st.mtimeMs >= latestMtime) {
        latestMtime = st.mtimeMs;
        latestSize = st.size;
      }
    }
  } catch {
    return {size: 0, mtimeMs: 0};
  }
  return {size: latestSize, mtimeMs: latestMtime};
}

function scheduleRecorderRestart(camId: string, reason?: string): void {
  if (isShuttingDown) return;
  const currentCam = hubState.cameras.find((c) => c.id === camId);
  const normalizedUrl = currentCam ? normalizeRtspUrl(currentCam.rtspUrl) : '';
  const shouldKeepRecording =
    Boolean(currentCam) &&
    Boolean(currentCam?.recording) &&
    isValidRtspUrl(normalizedUrl) &&
    !currentCam!.rtspUrl.includes('****');
  if (!shouldKeepRecording) {
    stopCameraRecorder(camId);
    return;
  }

  clearRecorderTimer(camId);
  const meta = recorderMetas.get(camId) ?? {
    startedAt: Date.now(),
    lastSize: 0,
    lastMtimeMs: 0,
    lastGrowthAt: Date.now(),
    retries: 0,
    transport: preferredTransport.get(camId) ?? 'tcp',
    stderrTail: '',
    restartTimer: null,
  };
  meta.retries += 1;
  const delayMs = Math.min(15000, 3000 + Math.min(4, meta.retries - 1) * 3000);
  if (reason && meta.retries <= 3) {
    console.warn(`[recorder:${camId}] reiniciando em ${Math.round(delayMs / 1000)}s: ${maskRtspSecrets(reason)}`);
  }
  meta.restartTimer = setTimeout(() => {
    meta.restartTimer = null;
    const latestCam = hubState.cameras.find((c) => c.id === camId);
    if (latestCam && latestCam.recording) {
      syncCameraRecorder(latestCam);
    }
  }, delayMs);
  recorderMetas.set(camId, meta);
}

function syncCameraRecorder(cam: CameraDevice): void {
  if (isShuttingDown) return;
  const normalizedUrl = normalizeRtspUrl(cam.rtspUrl);
  const shouldRecord = cam.recording && isValidRtspUrl(normalizedUrl) && !cam.rtspUrl.includes('****');
  if (!shouldRecord) {
    stopCameraRecorder(cam.id);
    return;
  }
  if (activeRecorders.has(cam.id)) return;
  clearRecorderTimer(cam.id);

  const baseDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
  const camDir = path.join(baseDir, safeCameraFolderName(cam.id));
  try {
    if (!fs.existsSync(camDir)) {
      fs.mkdirSync(camDir, {recursive: true});
    }
  } catch (err) {
    appendLog(
      'Armazenamento',
      'Disco',
      `Sem permissão para gravar "${cam.name}"`,
      `${camDir} · ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  const segSeconds = Math.max(60, Math.min(7200, (hubState.storageConfig.segmentMinutes || 15) * 60));
  const outputPattern = path.join(camDir, '%Y-%m-%d_%H-%M-%S.mp4');

  const prevMeta = recorderMetas.get(cam.id);
  const transport: 'tcp' | 'udp' = prevMeta?.transport ?? preferredTransport.get(cam.id) ?? 'tcp';
  const latestStat = getLatestCameraRecordingStat(cam.id);
  const now = Date.now();
  const meta: RecorderMeta = {
    startedAt: now,
    lastSize: latestStat.size,
    lastMtimeMs: latestStat.mtimeMs,
    lastGrowthAt: 0,
    retries: prevMeta?.retries ?? 0,
    transport,
    stderrTail: '',
    restartTimer: null,
  };
  recorderMetas.set(cam.id, meta);

  const proc = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+genpts+discardcorrupt',
      '-err_detect',
      'ignore_err',
      '-rtsp_transport',
      transport,
      '-timeout',
      '10000000',
      '-i',
      normalizedUrl,
      '-c',
      'copy',
      '-flush_packets',
      '1',
      '-f',
      'segment',
      '-segment_format',
      'mp4',
      '-segment_format_options',
      'movflags=frag_keyframe+empty_moov+default_base_moof',
      '-segment_time',
      String(segSeconds),
      '-segment_atclocktime',
      '1',
      '-reset_timestamps',
      '1',
      '-strftime',
      '1',
      outputPattern,
    ],
    {stdio: ['ignore', 'ignore', 'pipe']},
  );

  activeRecorders.set(cam.id, proc);

  proc.stderr?.on('data', (chunk: Buffer) => {
    meta.stderrTail = (meta.stderrTail + chunk.toString('utf-8')).slice(-800);
  });

  const handleExit = (reason: string) => {
    if (activeRecorders.get(cam.id) !== proc) return;
    activeRecorders.delete(cam.id);

    const lastLine = meta.stderrTail
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();

    // Alterna automaticamente entre TCP e UDP se o transporte atual falhar
    if (
      Date.now() - meta.startedAt < 15000 &&
      lastLine &&
      /461|unsupported transport|timeout|connection refused/i.test(lastLine)
    ) {
      meta.transport = meta.transport === 'tcp' ? 'udp' : 'tcp';
      preferredTransport.set(cam.id, meta.transport);
    }

    scheduleRecorderRestart(cam.id, lastLine || reason);
  };

  proc.on('exit', (code, signal) => {
    handleExit(`exit code=${code ?? 'null'} signal=${signal ?? 'null'}`);
  });
  proc.on('error', (err) => {
    handleExit(err.message);
  });
}

function runRecorderWatchdog(): void {
  if (isShuttingDown) return;
  const now = Date.now();
  let healthChanged = false;
  for (const cam of hubState.cameras) {
    const normalizedUrl = normalizeRtspUrl(cam.rtspUrl);
    const shouldRecord = cam.recording && isValidRtspUrl(normalizedUrl) && !cam.rtspUrl.includes('****');
    if (shouldRecord) {
      const proc = activeRecorders.get(cam.id);
      const meta = recorderMetas.get(cam.id);
      if (!proc) {
        if (!meta?.restartTimer) {
          syncCameraRecorder(cam);
        }
      } else if (meta) {
        const st = getLatestCameraRecordingStat(cam.id);
        if (st.mtimeMs > meta.lastMtimeMs || st.size !== meta.lastSize) {
          meta.lastMtimeMs = st.mtimeMs;
          meta.lastSize = st.size;
          meta.lastGrowthAt = now;
          meta.retries = 0;
        } else if (now - (meta.lastGrowthAt > 0 ? meta.lastGrowthAt : meta.startedAt) > 90000) {
          // Socket RTSP travado silenciosamente há > 90s: força reconexão imediata
          meta.transport = meta.transport === 'tcp' ? 'udp' : 'tcp';
          console.warn(`[recorder:${cam.id}] sem gravar dados há >90s, reconectando (${meta.transport.toUpperCase()})`);
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }
    }

    const health = getCameraHealthSnapshot(cam);
    const sig = `${health.online ? '1' : '0'}:${health.recordingHealth}:${health.lastRecordedAt ?? ''}`;
    if (lastCameraHealthSig.get(cam.id) !== sig) {
      lastCameraHealthSig.set(cam.id, sig);
      healthChanged = true;
    }
  }
  if (healthChanged) {
    broadcastStateUpdate();
  }
}

// Motor leve de detecção de movimento (FFmpeg 64x36 grayscale @ 2fps — baixo uso de CPU)
const MOTION_WIDTH = 64;
const MOTION_HEIGHT = 36;
const MOTION_FRAME_BYTES = MOTION_WIDTH * MOTION_HEIGHT;
const MOTION_MAX_EVENTS = 300;
const MOTION_COOLDOWN_MS = 15000;
const MOTION_PIXEL_DIFF_THRESHOLD = 24;
const MOTION_MIN_SCORE_BY_SENS: Record<MotionSensitivity, number> = {
  low: 6.5,
  medium: 3.5,
  high: 1.8,
};
const MOTION_EVENT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

interface MotionDetectorEntry {
  proc: ChildProcess;
  rtspUrl: string;
  sensitivity: MotionSensitivity;
  transport: 'tcp' | 'udp';
  retries: number;
  restartTimer: NodeJS.Timeout | null;
}

const motionDetectors = new Map<string, MotionDetectorEntry>();
const motionRestartTimers = new Map<string, NodeJS.Timeout>();
const motionLastTriggerAt = new Map<string, number>();

function normalizeMotionSensitivity(val: unknown): MotionSensitivity {
  if (val === 'low' || val === 'medium' || val === 'high') return val;
  return 'medium';
}

function ensureMotionDir(): void {
  if (!fs.existsSync(MOTION_SNAPSHOTS_DIR)) {
    fs.mkdirSync(MOTION_SNAPSHOTS_DIR, {recursive: true});
  }
}

function loadMotionEvents(): MotionEvent[] {
  try {
    ensureMotionDir();
    if (!fs.existsSync(MOTION_EVENTS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(MOTION_EVENTS_FILE, 'utf-8')) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is MotionEvent => Boolean(e && typeof e === 'object' && typeof (e as MotionEvent).id === 'string'))
      .slice(0, MOTION_MAX_EVENTS);
  } catch {
    return [];
  }
}

let motionEvents: MotionEvent[] = loadMotionEvents();

function writeFileAtomic(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp-${process.pid}`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function saveMotionEvents(): void {
  try {
    ensureMotionDir();
    writeFileAtomic(MOTION_EVENTS_FILE, JSON.stringify(motionEvents, null, 2));
  } catch {
    // ignore disk error without truncating existing file
  }
}

function resolveMotionSnapshotPath(eventId: string): string | null {
  if (!MOTION_EVENT_ID_RE.test(eventId)) return null;
  const resolved = path.resolve(MOTION_SNAPSHOTS_DIR, `${eventId}.jpg`);
  if (!resolved.startsWith(MOTION_SNAPSHOTS_DIR + path.sep)) return null;
  return resolved;
}

function deleteMotionSnapshotFile(eventId: string): void {
  const filePath = resolveMotionSnapshotPath(eventId);
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

function clearMotionTimer(camId: string): void {
  const t = motionRestartTimers.get(camId);
  if (t) {
    clearTimeout(t);
    motionRestartTimers.delete(camId);
  }
}

function stopCameraMotionDetector(camId: string): void {
  clearMotionTimer(camId);
  const entry = motionDetectors.get(camId);
  if (!entry) return;
  motionDetectors.delete(camId);
  if (entry.restartTimer) clearTimeout(entry.restartTimer);
  try {
    entry.proc.kill('SIGTERM');
  } catch {
    // ignore
  }
}

function stopAllMotionDetectors(): void {
  for (const camId of new Set([...motionDetectors.keys(), ...motionRestartTimers.keys()])) {
    stopCameraMotionDetector(camId);
  }
}

function buildMotionRtspUrl(rawUrl: string): string {
  // Em câmeras Intelbras/Dahua, usa o substream (subtype=1) para economizar banda e CPU na detecção
  const normalized = normalizeRtspUrl(rawUrl);
  if (/([?&]subtype=)0\b/i.test(normalized)) {
    return normalized.replace(/([?&]subtype=)0\b/i, '$11');
  }
  return normalized;
}

function captureMotionSnapshotFile(cam: CameraDevice, eventId: string): Promise<string | null> {
  const outPath = resolveMotionSnapshotPath(eventId);
  if (!outPath) return Promise.resolve(null);
  ensureMotionDir();

  // Aproveita frame fresco da RAM se o stream ao vivo estiver aberto
  const live = liveStreams.get(cam.id);
  if (live && live.lastFrame && Date.now() - live.lastFrameAt < 5000) {
    try {
      fs.writeFileSync(outPath, live.lastFrame);
      return Promise.resolve(`/api/motion/events/${eventId}/snapshot`);
    } catch {
      // fall back to ffmpeg grab
    }
  }

  return new Promise((resolve) => {
    const rtspUrl = buildMotionRtspUrl(cam.rtspUrl);
    const transport = preferredTransport.get(cam.id) ?? 'tcp';
    execFile(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-rtsp_transport',
        transport,
        '-timeout',
        '8000000',
        '-i',
        rtspUrl,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2:flags=fast_bilinear',
        '-q:v',
        '6',
        outPath,
      ],
      {timeout: 12000},
      (err) => {
        if (err || !fs.existsSync(outPath)) {
          resolve(null);
          return;
        }
        resolve(`/api/motion/events/${eventId}/snapshot`);
      },
    );
  });
}

const VALID_MOTION_CATEGORIES = new Set<MotionCategory>([
  'person',
  'car',
  'bicycle',
  'motorcycle',
  'animal',
  'other',
]);

function mapCocoClassToCategory(rawClass: string): MotionCategory | null {
  const c = rawClass.toLowerCase().trim();
  if (c === 'person') return 'person';
  if (c === 'car' || c === 'truck' || c === 'bus' || c === 'train') return 'car';
  if (c === 'bicycle') return 'bicycle';
  if (c === 'motorcycle') return 'motorcycle';
  if (
    c === 'dog' ||
    c === 'cat' ||
    c === 'bird' ||
    c === 'horse' ||
    c === 'sheep' ||
    c === 'cow' ||
    c === 'elephant' ||
    c === 'bear' ||
    c === 'zebra' ||
    c === 'giraffe'
  ) {
    return 'animal';
  }
  return null;
}

type TfModule = typeof import('@tensorflow/tfjs');
type CocoModel = import('@tensorflow-models/coco-ssd').ObjectDetection;
type JpegModule = typeof import('jpeg-js');

let detectorPromise: Promise<{tf: TfModule; model: CocoModel; jpeg: JpegModule}> | null = null;
let detectorReady = false;
let detectorError: string | null = null;
const motionClassifyQueue: string[] = [];
const motionClassifyQueuedSet = new Set<string>();
let motionClassifyRunning = false;
let motionClassifyProcessed = 0;
let motionClassifyTotal = 0;

async function ensureObjectDetector(): Promise<{tf: TfModule; model: CocoModel; jpeg: JpegModule}> {
  if (detectorPromise) return detectorPromise;
  detectorError = null;
  detectorPromise = (async () => {
    const [tf, cocoSsd, jpegMod] = await Promise.all([
      import('@tensorflow/tfjs'),
      import('@tensorflow-models/coco-ssd'),
      import('jpeg-js'),
    ]);
    const jpeg = ('default' in jpegMod && jpegMod.default ? jpegMod.default : jpegMod) as JpegModule;
    const model = await cocoSsd.load({base: 'lite_mobilenet_v2'});
    detectorReady = true;
    return {tf, model, jpeg};
  })().catch((err) => {
    detectorPromise = null;
    detectorReady = false;
    detectorError =
      err instanceof Error ? err.message : 'Falha ao carregar o modelo local de detecção.';
    throw err;
  });
  return detectorPromise;
}

async function classifyMotionSnapshotFile(eventId: string): Promise<{
  category: MotionCategory;
  categories: MotionCategory[];
  detections: MotionDetectionObject[];
} | null> {
  const filePath = resolveMotionSnapshotPath(eventId);
  if (!filePath || !fs.existsSync(filePath)) return null;

  const {tf, model, jpeg} = await ensureObjectDetector();
  const rawBuf = fs.readFileSync(filePath);
  const decoded = jpeg.decode(rawBuf, {useTArray: true});
  if (!decoded || !decoded.width || !decoded.height || !decoded.data) return null;

  const numPixels = decoded.width * decoded.height;
  const rgb = new Int32Array(numPixels * 3);
  for (let i = 0; i < numPixels; i++) {
    const off4 = i * 4;
    const off3 = i * 3;
    rgb[off3] = decoded.data[off4];
    rgb[off3 + 1] = decoded.data[off4 + 1];
    rgb[off3 + 2] = decoded.data[off4 + 2];
  }

  const tensor = tf.tensor3d(rgb, [decoded.height, decoded.width, 3], 'int32');
  let preds: Array<{class: string; score: number}> = [];
  try {
    preds = await model.detect(tensor, 12, 0.35);
  } finally {
    tensor.dispose();
  }

  const mapped: MotionDetectionObject[] = [];
  const categoryBestScore = new Map<MotionCategory, number>();
  for (const pred of preds) {
    const cat = mapCocoClassToCategory(pred.class);
    if (!cat) continue;
    const score = Math.round(pred.score * 1000) / 1000;
    mapped.push({category: cat, label: pred.class, score});
    const prev = categoryBestScore.get(cat) ?? 0;
    if (score > prev) categoryBestScore.set(cat, score);
  }

  mapped.sort((a, b) => b.score - a.score);
  const categories = Array.from(categoryBestScore.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([cat]) => cat);

  if (categories.length === 0) {
    return {category: 'other', categories: ['other'], detections: []};
  }
  return {
    category: categories[0],
    categories,
    detections: mapped.slice(0, 6),
  };
}

function enqueueMotionClassification(eventIds: string[]): number {
  let added = 0;
  for (const id of eventIds) {
    if (motionClassifyQueuedSet.has(id)) continue;
    motionClassifyQueuedSet.add(id);
    motionClassifyQueue.push(id);
    added += 1;
  }
  if (added > 0) {
    if (!motionClassifyRunning) {
      motionClassifyProcessed = 0;
      motionClassifyTotal = motionClassifyQueue.length;
    } else {
      motionClassifyTotal += added;
    }
    void runMotionClassificationQueue();
  }
  return added;
}

async function runMotionClassificationQueue(): Promise<void> {
  if (motionClassifyRunning) return;
  motionClassifyRunning = true;
  let dirtyCount = 0;

  try {
    while (motionClassifyQueue.length > 0 && !isShuttingDown) {
      const eventId = motionClassifyQueue.shift()!;
      motionClassifyQueuedSet.delete(eventId);
      const ev = motionEvents.find((e) => e.id === eventId);
      if (!ev || !ev.snapshotUrl) {
        motionClassifyProcessed += 1;
        continue;
      }

      try {
        const result = await classifyMotionSnapshotFile(eventId);
        if (result) {
          ev.category = result.category;
          ev.categories = result.categories;
          ev.detections = result.detections;
          ev.classificationStatus = 'classified';
          dirtyCount += 1;
        } else {
          ev.classificationStatus = 'unavailable';
        }
      } catch (err) {
        console.warn(`[motion-classify:${eventId}]`, err instanceof Error ? err.message : String(err));
        ev.classificationStatus = 'unavailable';
        // Se falhou ao baixar/carregar o modelo, interrompe a fila para não ficar travando em loop
        if (!detectorReady && detectorError) {
          while (motionClassifyQueue.length > 0) {
            const remId = motionClassifyQueue.shift()!;
            motionClassifyQueuedSet.delete(remId);
          }
          break;
        }
      } finally {
        motionClassifyProcessed += 1;
      }

      if (dirtyCount >= 1 && (motionClassifyQueue.length === 0 || dirtyCount >= 3)) {
        saveMotionEvents();
        broadcastStateUpdate();
        dirtyCount = 0;
      }
      // Breve pausa para manter CPU baixa em servidores domésticos
      if (motionClassifyQueue.length > 0) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
  } finally {
    if (dirtyCount > 0) {
      saveMotionEvents();
      broadcastStateUpdate();
    }
    motionClassifyRunning = false;
  }
}

async function recordMotionEvent(cam: CameraDevice, intensity: number): Promise<void> {
  const eventId = `mov_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const sensitivity = normalizeMotionSensitivity(cam.motionSensitivity);
  const roundedIntensity = Math.min(100, Math.max(0.1, Math.round(intensity * 10) / 10));
  const snapshotUrl = await captureMotionSnapshotFile(cam, eventId);

  const event: MotionEvent = {
    id: eventId,
    cameraId: cam.id,
    cameraName: cam.name,
    room: cam.room,
    timestamp: nowIso(),
    intensity: roundedIntensity,
    sensitivity,
    snapshotUrl,
    classificationStatus: snapshotUrl ? 'pending' : 'unavailable',
  };

  motionEvents.unshift(event);
  if (motionEvents.length > MOTION_MAX_EVENTS) {
    const removed = motionEvents.splice(MOTION_MAX_EVENTS);
    for (const old of removed) {
      deleteMotionSnapshotFile(old.id);
    }
  }
  saveMotionEvents();

  const liveCam = hubState.cameras.find((c) => c.id === cam.id);
  if (liveCam) {
    liveCam.lastMotionAt = event.timestamp;
  }

  const sensLabel =
    sensitivity === 'high' ? 'alta' : sensitivity === 'low' ? 'baixa' : 'média';
  const log = appendLog(
    'Câmeras',
    'Movimento',
    `Movimento detectado em ${cam.name}`,
    `${cam.room} · intensidade ${roundedIntensity.toFixed(1)}% · sensibilidade ${sensLabel}`,
  );
  broadcastStateUpdate(log);

  if (snapshotUrl) {
    enqueueMotionClassification([eventId]);
  }
}

function syncCameraMotionDetector(cam: CameraDevice): void {
  const normalizedUrl = normalizeRtspUrl(cam.rtspUrl);
  const shouldRun =
    Boolean(cam.motionDetection) && isValidRtspUrl(normalizedUrl) && !cam.rtspUrl.includes('****');

  if (!shouldRun) {
    stopCameraMotionDetector(cam.id);
    return;
  }

  const sensitivity = normalizeMotionSensitivity(cam.motionSensitivity);
  const existing = motionDetectors.get(cam.id);
  if (existing && existing.rtspUrl === cam.rtspUrl && existing.sensitivity === sensitivity) {
    return;
  }
  if (existing) {
    stopCameraMotionDetector(cam.id);
  }
  clearMotionTimer(cam.id);

  const detectUrl = buildMotionRtspUrl(cam.rtspUrl);
  const transport = preferredTransport.get(cam.id) ?? 'tcp';
  const proc = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+genpts+discardcorrupt',
      '-err_detect',
      'ignore_err',
      '-use_wallclock_as_timestamps',
      '1',
      '-rtsp_transport',
      transport,
      '-timeout',
      '10000000',
      '-i',
      detectUrl,
      '-an',
      '-vf',
      `fps=2,scale=${MOTION_WIDTH}:${MOTION_HEIGHT}:flags=fast_bilinear,format=gray`,
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    {stdio: ['ignore', 'pipe', 'pipe']},
  );

  const entry: MotionDetectorEntry = {
    proc,
    rtspUrl: cam.rtspUrl,
    sensitivity,
    transport,
    retries: 0,
    restartTimer: null,
  };
  motionDetectors.set(cam.id, entry);

  let pending: Buffer = Buffer.alloc(0);
  let prevFrame: Buffer | null = null;
  let consecutiveHits = 0;
  let gotFrame = false;

  proc.stdout?.on('data', (chunk: Buffer) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (pending.length >= MOTION_FRAME_BYTES) {
      const frame = pending.subarray(0, MOTION_FRAME_BYTES);
      pending = pending.subarray(MOTION_FRAME_BYTES);
      gotFrame = true;

      if (!prevFrame) {
        prevFrame = Buffer.from(frame);
        continue;
      }

      let changed = 0;
      for (let i = 0; i < MOTION_FRAME_BYTES; i++) {
        if (Math.abs(frame[i] - prevFrame[i]) > MOTION_PIXEL_DIFF_THRESHOLD) {
          changed += 1;
        }
      }
      prevFrame = Buffer.from(frame);

      const scorePct = (changed / MOTION_FRAME_BYTES) * 100;
      // Ignora troca brusca de imagem inteira (ex.: IR dia/noite ligando ou desligando)
      if (scorePct > 78) {
        consecutiveHits = 0;
        continue;
      }

      const threshold = MOTION_MIN_SCORE_BY_SENS[sensitivity];
      if (scorePct >= threshold) {
        consecutiveHits += 1;
        const lastAt = motionLastTriggerAt.get(cam.id) ?? 0;
        const now = Date.now();
        if (consecutiveHits >= 2 && now - lastAt >= MOTION_COOLDOWN_MS) {
          motionLastTriggerAt.set(cam.id, now);
          consecutiveHits = 0;
          const latestCam = hubState.cameras.find((c) => c.id === cam.id);
          if (latestCam && latestCam.motionDetection) {
            void recordMotionEvent(latestCam, scorePct);
          }
        }
      } else {
        consecutiveHits = 0;
      }
    }
  });

  // Consome stderr para não bloquear o pipe do FFmpeg
  proc.stderr?.on('data', () => {
    // ignore
  });

  const handleExit = () => {
    if (motionDetectors.get(cam.id) !== entry) return;
    motionDetectors.delete(cam.id);
    const latestCam = hubState.cameras.find((c) => c.id === cam.id);
    if (!latestCam || !latestCam.motionDetection) return;
    const delayMs = gotFrame ? 5000 : 12000;
    const timer = setTimeout(() => {
      motionRestartTimers.delete(cam.id);
      const camNow = hubState.cameras.find((c) => c.id === cam.id);
      if (camNow && camNow.motionDetection) {
        syncCameraMotionDetector(camNow);
      }
    }, delayMs);
    motionRestartTimers.set(cam.id, timer);
  };

  proc.on('exit', handleExit);
  proc.on('error', handleExit);
}

function runMotionWatchdog(): void {
  for (const cam of hubState.cameras) {
    const normalizedUrl = normalizeRtspUrl(cam.rtspUrl);
    const shouldRun =
      Boolean(cam.motionDetection) && isValidRtspUrl(normalizedUrl) && !cam.rtspUrl.includes('****');
    if (shouldRun && !motionDetectors.has(cam.id) && !motionRestartTimers.has(cam.id)) {
      syncCameraMotionDetector(cam);
    } else if (!shouldRun && motionDetectors.has(cam.id)) {
      stopCameraMotionDetector(cam.id);
    }
  }
}

// Motor compartilhado de streaming ao vivo MJPEG via FFmpeg (baixa latência, sem dependências extras)
const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);
const MJPEG_BOUNDARY = 'domushubframe';

interface LiveStreamSession {
  cameraId: string;
  rtspUrl: string;
  transport: 'tcp' | 'udp';
  proc: ChildProcess;
  clients: Set<express.Response>;
  frameWaiters: Set<(frame: Buffer | null) => void>;
  lastFrame: Buffer | null;
  idleTimer: NodeJS.Timeout | null;
  watchdogTimer: NodeJS.Timeout | null;
  startedAt: number;
  lastPolledAt: number;
  frameCount: number;
  lastFrameAt: number;
  lastEmitAt: number;
  lastError: string | null;
}

const liveStreams = new Map<string, LiveStreamSession>();
const lastStreamErrors = new Map<string, string>();
const wsLiveSubscriptions = new Map<WebSocket, Set<string>>();
const LIVE_MIN_FRAME_INTERVAL_MS = 45;
const WS_LIVE_MAX_BUFFERED_BYTES = 512 * 1024;

function hasLiveWsSubscriber(camId: string): boolean {
  for (const [ws, subs] of wsLiveSubscriptions) {
    if (ws.readyState === WebSocket.OPEN && subs.has(camId)) {
      return true;
    }
  }
  return false;
}

function encodeLiveFramePacket(camId: string, frameCount: number, jpeg: Buffer): Buffer {
  const idBuf = Buffer.from(camId, 'utf-8');
  const header = Buffer.allocUnsafe(1 + idBuf.length + 4);
  header.writeUInt8(idBuf.length, 0);
  idBuf.copy(header, 1);
  header.writeUInt32BE(frameCount >>> 0, 1 + idBuf.length);
  return Buffer.concat([header, jpeg]);
}

function broadcastLiveWsFrame(camId: string, frameCount: number, jpeg: Buffer): void {
  let packet: Buffer | null = null;
  for (const [ws, subs] of wsLiveSubscriptions) {
    if (ws.readyState !== WebSocket.OPEN || !subs.has(camId)) continue;
    // Drop intermediate frame if client socket is temporarily congested so video never falls behind
    if (ws.bufferedAmount > WS_LIVE_MAX_BUFFERED_BYTES) continue;
    if (!packet) packet = encodeLiveFramePacket(camId, frameCount, jpeg);
    try {
      ws.send(packet, {binary: true});
    } catch {
      // ignore send errors on closing socket
    }
  }
}

function broadcastLiveWsMeta(
  camId: string,
  meta: {transport: string; active: boolean; error: string | null},
): void {
  let payload: string | null = null;
  for (const [ws, subs] of wsLiveSubscriptions) {
    if (ws.readyState !== WebSocket.OPEN || !subs.has(camId)) continue;
    if (!payload) payload = JSON.stringify({type: 'meta', cameraId: camId, ...meta});
    try {
      ws.send(payload);
    } catch {
      // ignore
    }
  }
}
const preferredTransport = new Map<string, 'tcp' | 'udp'>();

function stopLiveStream(camId: string): void {
  const session = liveStreams.get(camId);
  if (!session) return;
  liveStreams.delete(camId);
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }
  if (session.watchdogTimer) {
    clearInterval(session.watchdogTimer);
    session.watchdogTimer = null;
  }
  for (const resolve of session.frameWaiters) {
    try {
      resolve(null);
    } catch {
      // ignore
    }
  }
  session.frameWaiters.clear();
  for (const client of session.clients) {
    try {
      if (!client.writableEnded && !client.destroyed) client.end();
    } catch {
      // ignore
    }
  }
  session.clients.clear();
  try {
    session.proc.kill('SIGTERM');
  } catch {
    // ignore
  }
}

function stopAllLiveStreams(): void {
  for (const camId of Array.from(liveStreams.keys())) {
    stopLiveStream(camId);
  }
}

function writeMjpegFrame(res: express.Response, frame: Buffer): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(
      `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
    );
    res.write(frame);
    res.write('\r\n');
    return true;
  } catch {
    return false;
  }
}

function getOrStartLiveStream(cam: CameraDevice): LiveStreamSession {
  const existing = liveStreams.get(cam.id);
  if (existing && existing.rtspUrl === cam.rtspUrl) {
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    return existing;
  }
  if (existing) {
    stopLiveStream(cam.id);
  }

  // Fluxo ao vivo com baixa latência, tolerância a jitter/pacotes fora de ordem e sem duplicar quadros
  const transport = preferredTransport.get(cam.id) ?? 'tcp';
  const normalizedUrl = normalizeRtspUrl(cam.rtspUrl);
  const proc = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+nobuffer+genpts+discardcorrupt',
      '-flags',
      'low_delay',
      '-err_detect',
      'ignore_err',
      '-use_wallclock_as_timestamps',
      '1',
      '-rtsp_transport',
      transport,
      '-timeout',
      '10000000',
      '-reorder_queue_size',
      '1024',
      '-max_delay',
      '500000',
      '-buffer_size',
      '2097152',
      '-analyzeduration',
      '1500000',
      '-probesize',
      '2000000',
      '-threads',
      '2',
      '-i',
      normalizedUrl,
      '-an',
      '-vf',
      'scale=960:-2:flags=fast_bilinear,format=yuvj420p',
      '-q:v',
      '6',
      '-flush_packets',
      '1',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ],
    {stdio: ['ignore', 'pipe', 'pipe']},
  );

  const now = Date.now();
  const session: LiveStreamSession = {
    cameraId: cam.id,
    rtspUrl: cam.rtspUrl,
    transport,
    proc,
    clients: new Set(),
    frameWaiters: new Set(),
    lastFrame: null,
    idleTimer: null,
    watchdogTimer: null,
    startedAt: now,
    lastPolledAt: now,
    frameCount: 0,
    lastFrameAt: 0,
    lastEmitAt: 0,
    lastError: null,
  };
  liveStreams.set(cam.id, session);
  lastStreamErrors.delete(cam.id);

  // Watchdog: encerra se ficar sem espectadores por 12s ou se travar sem quadros por 12-15s
  session.watchdogTimer = setInterval(() => {
    if (liveStreams.get(cam.id) !== session) return;
    const t = Date.now();
    const hasViewers =
      session.clients.size > 0 || hasLiveWsSubscriber(cam.id) || t - session.lastPolledAt < 12000;
    if (!hasViewers) {
      stopLiveStream(cam.id);
      return;
    }
    const stalledInitial = session.frameCount === 0 && t - session.startedAt > 12000;
    const stalledActive = session.frameCount > 0 && t - session.lastFrameAt > 15000;
    if (stalledInitial || stalledActive) {
      // Só alterna TCP<->UDP quando nunca conseguiu abrir vídeo; se já estava fluindo em TCP,
      // reconecta no mesmo transporte para não cair acidentalmente em UDP com perda de pacotes.
      const nextTransport: 'tcp' | 'udp' = stalledInitial
        ? session.transport === 'tcp'
          ? 'udp'
          : 'tcp'
        : session.transport;
      preferredTransport.set(cam.id, nextTransport);
      const msg = stalledInitial
        ? `Timeout sem receber vídeo via RTSP ${session.transport.toUpperCase()} — alternando para ${nextTransport.toUpperCase()}`
        : `Fluxo travado há mais de 15s — reconectando via ${nextTransport.toUpperCase()}`;
      session.lastError = msg;
      lastStreamErrors.set(cam.id, msg);
      broadcastLiveWsMeta(cam.id, {transport: nextTransport, active: false, error: msg});
      stopLiveStream(cam.id);
    }
  }, 3000);

  let stderrBuffer = '';
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderrBuffer = (stderrBuffer + chunk.toString('utf-8')).slice(-1200);
    const lastLine = stderrBuffer
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();
    if (lastLine) {
      const sanitized = maskRtspSecrets(lastLine);
      session.lastError = sanitized;
      lastStreamErrors.set(cam.id, sanitized);
    }
  });

  let pending: Buffer = Buffer.alloc(0);
  proc.stdout?.on('data', (chunk: Buffer) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (true) {
      const start = pending.indexOf(JPEG_SOI);
      if (start === -1) {
        pending = Buffer.alloc(0);
        break;
      }
      if (start > 0) {
        pending = pending.subarray(start);
      }
      const end = pending.indexOf(JPEG_EOI, 2);
      if (end === -1) {
        if (pending.length > 5 * 1024 * 1024) {
          pending = Buffer.alloc(0);
        }
        break;
      }
      const frame = pending.subarray(0, end + 2);
      pending = pending.subarray(end + 2);

      const frameNow = Date.now();
      session.lastFrameAt = frameNow;
      session.lastError = null;
      lastStreamErrors.delete(cam.id);

      // Mantém ritmo suave até ~22fps sem duplicar quadros em câmeras de 10/12/15/20fps
      if (session.frameCount > 0 && frameNow - session.lastEmitAt < LIVE_MIN_FRAME_INTERVAL_MS) {
        session.lastFrame = frame;
        continue;
      }

      session.lastEmitAt = frameNow;
      session.lastFrame = frame;
      session.frameCount += 1;

      if (session.frameWaiters.size > 0) {
        for (const resolve of Array.from(session.frameWaiters)) {
          session.frameWaiters.delete(resolve);
          resolve(frame);
        }
      }

      broadcastLiveWsFrame(cam.id, session.frameCount, frame);

      for (const client of Array.from(session.clients)) {
        if (!writeMjpegFrame(client, frame)) {
          session.clients.delete(client);
        }
      }
    }
  });

  const cleanup = () => {
    if (liveStreams.get(cam.id) !== session) return;
    liveStreams.delete(cam.id);
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    if (session.watchdogTimer) {
      clearInterval(session.watchdogTimer);
      session.watchdogTimer = null;
    }

    // Se a câmera rejeitou RTSP TCP (erro 461 / Unsupported transport), alterna automaticamente para UDP
    if (
      session.frameCount === 0 &&
      session.transport === 'tcp' &&
      session.lastError &&
      /461|unsupported transport/i.test(session.lastError)
    ) {
      preferredTransport.set(cam.id, 'udp');
    }

    if (session.frameCount === 0 && session.lastError) {
      console.warn(`[live] ${cam.name} (${cam.id}) falhou [${session.transport}]: ${session.lastError}`);
      appendLog('Câmeras', `RTSP ${session.transport.toUpperCase()}`, `Falha ao abrir vídeo ao vivo de ${cam.name}`, session.lastError);
    }

    for (const resolve of session.frameWaiters) {
      try {
        resolve(null);
      } catch {
        // ignore
      }
    }
    session.frameWaiters.clear();

    for (const client of session.clients) {
      try {
        if (!client.writableEnded && !client.destroyed) client.end();
      } catch {
        // ignore
      }
    }
    session.clients.clear();
  };

  proc.on('exit', cleanup);
  proc.on('error', (err) => {
    session.lastError = err.message;
    lastStreamErrors.set(cam.id, err.message);
    cleanup();
  });
  return session;
}

function waitForFirstFrame(session: LiveStreamSession, timeoutMs = 6000): Promise<Buffer | null> {
  if (session.lastFrame) return Promise.resolve(session.lastFrame);
  return new Promise((resolve) => {
    let done = false;
    const finish = (frame: Buffer | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      session.frameWaiters.delete(finish);
      resolve(frame);
    };
    const timer = setTimeout(() => finish(session.lastFrame), timeoutMs);
    session.frameWaiters.add(finish);
  });
}

function waitForNextFrame(
  session: LiveStreamSession,
  afterFrameCount: number,
  timeoutMs = 1200,
): Promise<Buffer | null> {
  if (session.lastFrame && session.frameCount !== afterFrameCount) {
    return Promise.resolve(session.lastFrame);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (frame: Buffer | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      session.frameWaiters.delete(finish);
      resolve(frame);
    };
    const timer = setTimeout(() => finish(session.lastFrame), timeoutMs);
    session.frameWaiters.add(finish);
  });
}

function scheduleLiveStreamIdleStop(camId: string): void {
  const session = liveStreams.get(camId);
  if (!session || session.clients.size > 0 || hasLiveWsSubscriber(camId) || session.idleTimer) {
    return;
  }
  session.idleTimer = setTimeout(() => {
    const current = liveStreams.get(camId);
    if (current && current.clients.size === 0 && !hasLiveWsSubscriber(camId)) {
      stopLiveStream(camId);
    }
  }, 10000);
}

function isValidRtspUrl(raw: string): boolean {
  try {
    const parsed = new URL(normalizeRtspUrl(raw));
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
    const normalizedUrl = normalizeRtspUrl(rtspUrl);
    execFile(
      'ffmpeg',
      ['-y', '-rtsp_transport', 'tcp', '-i', normalizedUrl, '-frames:v', '1', '-q:v', '4', outputPath],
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
  const secondary: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const parts = info.address.split('.');
      if (parts.length !== 4) continue;
      const first = Number(parts[0]);
      const second = Number(parts[1]);
      // Skip link-local APIPA addresses (169.254.x.x)
      if (first === 169 && second === 254) continue;
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      // Prefer typical home LAN ranges over Docker bridge subnets
      if (first === 192 && second === 168) {
        return prefix;
      }
      if (first === 10) {
        candidates.push(prefix);
      } else if (first === 172 && second >= 16 && second <= 31) {
        secondary.push(prefix);
      }
    }
  }
  return candidates[0] ?? secondary[0] ?? '192.168.0';
}

function isValidSubnetPrefix(raw: string): boolean {
  const parts = raw.trim().split('.');
  if (parts.length !== 3) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function normalizeSubnetPrefix(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\.\*$/, '')
    .replace(/\.+$/, '');
  if (!cleaned) return null;
  if (isValidSubnetPrefix(cleaned)) return cleaned;
  const parts = cleaned.split('.');
  if (
    parts.length === 4 &&
    parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255)
  ) {
    return `${parts[0]}.${parts[1]}.${parts[2]}`;
  }
  return null;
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

function getBroadlinkDeviceLabel(devType: number): string {
  const labels: Record<number, string> = {
    0x2712: 'Broadlink RM2',
    0x272a: 'Broadlink RM2 Pro Plus',
    0x2737: 'Broadlink RM3 Mini',
    0x273d: 'Broadlink RM Pro Phicomm',
    0x27a9: 'Broadlink RM2 Pro Plus R2',
    0x27c2: 'Broadlink RM3 Mini',
    0x27d1: 'Broadlink RM3 Mini',
    0x520b: 'Broadlink RM4C Mini',
    0x520c: 'Broadlink RM4 Mini',
    0x520d: 'Broadlink RM4C Mini',
    0x5213: 'Broadlink RM4 Mate',
    0x5216: 'Broadlink RM4 Mini',
    0x5f36: 'Broadlink RM4 Mini',
    0x6026: 'Broadlink RM4 Pro',
    0x61a2: 'Broadlink RM4 Pro',
    0x649b: 'Broadlink RM4 Pro',
    0x6539: 'Broadlink RM4C Mini',
    0x653a: 'Broadlink RM4 Mini',
  };
  return labels[devType] ?? `Broadlink IR (0x${devType.toString(16)})`;
}

function detectLocalIpv4Address(subnetPrefix: string): string {
  const nets = os.networkInterfaces();
  let fallback = '0.0.0.0';
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith(`${subnetPrefix}.`)) {
        return entry.address;
      }
      if (fallback === '0.0.0.0') {
        fallback = entry.address;
      }
    }
  }
  return fallback;
}

function discoverBroadlinkUdp(
  subnetPrefix: string,
  timeoutMs = 1400,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  return new Promise((resolve) => {
    const found = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
    const startedAt = Date.now();
    let closed = false;
    let socket: dgram.Socket | null = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      }
      resolve(Array.from(found.values()));
    };

    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
      socket = dgram.createSocket({type: 'udp4', reuseAddr: true});
    } catch {
      resolve([]);
      return;
    }

    socket.on('error', () => {
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      try {
        if (!msg || msg.length < 0x40) return;
        const key = `${rinfo.address}:80`;
        if (found.has(key)) return;

        const devType = msg.readUInt16LE(0x34);
        const macBytes = Array.from(msg.subarray(0x3a, 0x40)).reverse();
        const mac = macBytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
        const label = getBroadlinkDeviceLabel(devType);

        let deviceName = label;
        if (msg.length > 0x40) {
          const rawName = msg.subarray(0x40).toString('utf8').split('\0')[0]?.trim();
          if (rawName && /^[\x20-\x7E\u00C0-\u00FF]+$/.test(rawName)) {
            deviceName = `${rawName} (${label})`;
          }
        }

        found.set(key, {
          ip: rinfo.address,
          port: 80,
          latencyMs: Math.max(1, Date.now() - startedAt),
          protocol: 'Broadlink IR',
          brand: label,
          suggestedName: deviceName,
          endpoint: `broadlink://${rinfo.address}:80`,
          mac,
          note: `Dispositivo Broadlink IR detectado via UDP 80 (tipo 0x${devType.toString(16)})`,
        });
      } catch {
        // ignore malformed UDP response
      }
    });

    timer = setTimeout(finish, timeoutMs + 250);

    try {
      socket.bind(0, () => {
        if (!socket || closed) return;
        try {
          socket.setBroadcast(true);
          const addr = socket.address();
          const localPort = typeof addr === 'object' && addr ? addr.port : 0;
          const localIp = detectLocalIpv4Address(subnetPrefix);
          const ipOctets = localIp.split('.').map((o) => Number(o) || 0);

          const packet = Buffer.alloc(0x30, 0);
          const now = new Date();
          const tzOffset = Math.trunc(-now.getTimezoneOffset() / 60);
          packet.writeInt32LE(tzOffset, 0x08);
          packet.writeUInt16LE(now.getFullYear(), 0x0c);
          packet[0x0e] = now.getMinutes();
          packet[0x0f] = now.getHours();
          packet[0x10] = now.getFullYear() - 2000;
          packet[0x11] = now.getDay() === 0 ? 7 : now.getDay();
          packet[0x12] = now.getDate();
          packet[0x13] = now.getMonth() + 1;
          packet[0x18] = ipOctets[0] ?? 0;
          packet[0x19] = ipOctets[1] ?? 0;
          packet[0x1a] = ipOctets[2] ?? 0;
          packet[0x1b] = ipOctets[3] ?? 0;
          packet.writeUInt16LE(localPort, 0x1c);
          packet[0x26] = 0x06;

          let checksum = 0xbeaf;
          for (let i = 0; i < packet.length; i++) {
            checksum = (checksum + packet[i]) & 0xffff;
          }
          packet.writeUInt16LE(checksum, 0x20);

          const targets = [`${subnetPrefix}.255`, '255.255.255.255'];
          for (const target of targets) {
            socket.send(packet, 0, packet.length, 80, target, () => {
              // ignore broadcast send errors on isolated interfaces
            });
          }
        } catch {
          // ignore setup errors and finish after timeout
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(finish, timeoutMs);
      });
    } catch {
      finish();
    }
  });
}

function discoverGreeUdp(
  subnetPrefix: string,
  timeoutMs = 1400,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  return new Promise((resolve) => {
    const found = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
    const startedAt = Date.now();
    let closed = false;
    let socket: dgram.Socket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      }
      resolve(Array.from(found.values()));
    };

    try {
      socket = dgram.createSocket({type: 'udp4', reuseAddr: true});
    } catch {
      resolve([]);
      return;
    }

    socket.on('error', () => {
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      const key = `${rinfo.address}:7000`;
      if (found.has(key)) return;
      try {
        const text = msg.toString('utf8').trim();
        const parsed = JSON.parse(text) as {t?: string; cid?: string; mac?: string; pack?: string};
        if (parsed.t !== 'pack') return;
        const mac = typeof parsed.cid === 'string' && parsed.cid
          ? parsed.cid
          : typeof parsed.mac === 'string'
            ? parsed.mac
            : undefined;
        found.set(key, {
          ip: rinfo.address,
          port: 7000,
          latencyMs: Math.max(1, Date.now() - startedAt),
          protocol: 'Tuya LAN',
          brand: 'Gree AC',
          suggestedName: `Ar-Condicionado Gree (${rinfo.address.split('.')[3]})`,
          endpoint: `gree://${rinfo.address}:7000`,
          mac,
          note: 'Resposta direta ao broadcast Gree (UDP 7000)',
        });
      } catch {
        // ignore non-JSON UDP packets
      }
    });

    timer = setTimeout(finish, timeoutMs + 250);

    try {
      socket.bind(0, () => {
        if (!socket || closed) return;
        try {
          socket.setBroadcast(true);
          const payload = Buffer.from(JSON.stringify({t: 'scan'}));
          const targets = [`${subnetPrefix}.255`, '255.255.255.255'];
          for (const target of targets) {
            socket.send(payload, 0, payload.length, 7000, target, () => {
              // ignore broadcast send errors
            });
          }
        } catch {
          // ignore setup errors
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(finish, timeoutMs);
      });
    } catch {
      finish();
    }
  });
}

const TUYA_UDP_KEY = crypto.createHash('md5').update('yGAdlopoPVldABfn').digest();

function parseTuyaUdpPacket(msg: Buffer): {gwId?: string; ip?: string; version?: string; productKey?: string} | null {
  if (!msg || msg.length < 20) return null;
  // Tuya broadcast packets often start with 0x000055aa prefix and end with 0x0000aa55
  let jsonText: string | null = null;
  const startsWithMagic = msg.readUInt32BE(0) === 0x000055aa;

  if (startsWithMagic) {
    const payloadLen = msg.readUInt32BE(12);
    const payloadStart = 20;
    const payloadEnd = Math.min(msg.length - 8, 16 + payloadLen - 8);
    if (payloadEnd > payloadStart) {
      const slice = msg.subarray(payloadStart, payloadEnd);
      const plain = slice.toString('utf8').trim();
      if (plain.startsWith('{') && plain.endsWith('}')) {
        jsonText = plain;
      } else if (slice.length >= 16 && slice.length % 16 === 0) {
        try {
          const decipher = crypto.createDecipheriv('aes-128-ecb', TUYA_UDP_KEY, null);
          decipher.setAutoPadding(true);
          const decrypted = Buffer.concat([decipher.update(slice), decipher.final()])
            .toString('utf8')
            .trim();
          if (decrypted.startsWith('{')) {
            jsonText = decrypted;
          }
        } catch {
          // leave jsonText null; caller can still record sender IP on valid magic header
        }
      }
    }
  } else {
    const plain = msg.toString('utf8').trim();
    if (plain.startsWith('{') && plain.endsWith('}')) {
      jsonText = plain;
    }
  }

  if (jsonText) {
    try {
      const parsed = JSON.parse(jsonText) as {
        gwId?: string;
        ip?: string;
        version?: string;
        productKey?: string;
      };
      if (parsed.gwId || parsed.ip || parsed.productKey) {
        return parsed;
      }
    } catch {
      return null;
    }
  }

  // Fallback for valid Tuya v3.4+ discovery header whose encryption differs
  if (startsWithMagic && msg.length >= 48) {
    return {};
  }
  return null;
}

function discoverTuyaUdp(
  timeoutMs = 5200,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  return new Promise((resolve) => {
    const found = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
    const startedAt = Date.now();
    const sockets: dgram.Socket[] = [];
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      for (const s of sockets) {
        try {
          s.close();
        } catch {
          // ignore close errors
        }
      }
      resolve(Array.from(found.values()));
    };

    const listenPort = (port: number) => {
      let sock: dgram.Socket;
      try {
        sock = dgram.createSocket({type: 'udp4', reuseAddr: true});
      } catch {
        return;
      }
      sockets.push(sock);

      sock.on('error', () => {
        try {
          sock.close();
        } catch {
          // ignore
        }
      });

      sock.on('message', (msg, rinfo) => {
        try {
          const parsed = parseTuyaUdpPacket(msg);
          if (!parsed) return;
          const ip = typeof parsed.ip === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(parsed.ip)
            ? parsed.ip
            : rinfo.address;
          const key = `${ip}:6668`;
          const existing = found.get(key);
          const idPart = parsed.gwId ? ` · id=${parsed.gwId}` : '';
          const verPart = parsed.version ? ` v${parsed.version}` : '';
          if (existing && (!parsed.gwId || existing.mac)) return;
          found.set(key, {
            ip,
            port: 6668,
            latencyMs: Math.max(1, Date.now() - startedAt),
            protocol: 'Tuya LAN',
            brand: `Tuya / Smart Life${verPart}`,
            suggestedName: parsed.gwId
              ? `Dispositivo Tuya (${ip.split('.')[3]})`
              : `AC / IR Tuya (${ip.split('.')[3]})`,
            endpoint: `${ip}:6668${idPart}`,
            mac: parsed.gwId,
            note: `Anúncio Tuya detectado via UDP ${port}${parsed.version ? ` (versão ${parsed.version})` : ''}.`,
          });
        } catch {
          // ignore malformed broadcast
        }
      });

      try {
        sock.bind(port, '0.0.0.0');
      } catch {
        // port might be in use or restricted
      }
    };

    listenPort(6666);
    listenPort(6667);

    if (sockets.length === 0) {
      finish();
      return;
    }
    timer = setTimeout(finish, timeoutMs);
  });
}

function discoverMideaUdp(
  subnetPrefix: string,
  timeoutMs = 2000,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  return new Promise((resolve) => {
    const found = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
    const startedAt = Date.now();
    let closed = false;
    let socket: dgram.Socket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      }
      resolve(Array.from(found.values()));
    };

    try {
      socket = dgram.createSocket({type: 'udp4', reuseAddr: true});
    } catch {
      resolve([]);
      return;
    }

    socket.on('error', () => {
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      try {
        if (!msg || msg.length < 32) return;
        const isMideaHeader = msg[0] === 0x5a && msg[1] === 0x5a;
        if (!isMideaHeader && !msg.toString('utf8').toLowerCase().includes('midea')) return;
        const key = `${rinfo.address}:6444`;
        if (found.has(key)) return;
        found.set(key, {
          ip: rinfo.address,
          port: 6444,
          latencyMs: Math.max(1, Date.now() - startedAt),
          protocol: 'Tuya LAN',
          brand: 'Midea / Springer / Carrier / Comfee',
          suggestedName: `AC Midea/Springer (${rinfo.address.split('.')[3]})`,
          endpoint: `midea://${rinfo.address}:6444`,
          note: 'Resposta direta ao broadcast Midea/Springer/Carrier (UDP 6445/20086).',
        });
      } catch {
        // ignore malformed packet
      }
    });

    // Standard Midea LAN v2/v3 discovery packet
    const discoveryPacket = Buffer.from(
      '5a5a01114800920000000000000000000000000000000000000000000000000000000000000000007f75bd6b3e87643012979d22473c2a1b4b2a1953841118a3919c87a3b1457b93',
      'hex',
    );

    timer = setTimeout(finish, timeoutMs + 250);

    try {
      socket.bind(0, () => {
        if (!socket || closed) return;
        try {
          socket.setBroadcast(true);
          const targets = [`${subnetPrefix}.255`, '255.255.255.255'];
          for (const target of targets) {
            for (const port of [6445, 20086]) {
              socket.send(discoveryPacket, 0, discoveryPacket.length, port, target, () => {
                // ignore broadcast send errors
              });
            }
          }
        } catch {
          // ignore setup errors
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(finish, timeoutMs);
      });
    } catch {
      finish();
    }
  });
}

function discoverSsdpClimateDevices(
  timeoutMs = 2200,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  return new Promise((resolve) => {
    const found = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
    const startedAt = Date.now();
    let closed = false;
    let socket: dgram.Socket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore close errors
        }
      }
      resolve(Array.from(found.values()));
    };

    try {
      socket = dgram.createSocket({type: 'udp4', reuseAddr: true});
    } catch {
      resolve([]);
      return;
    }

    socket.on('error', () => {
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      try {
        const text = msg.toString('utf8');
        const lower = text.toLowerCase();
        const strongClimateHit =
          /aircon|air-condition|aircondition|windfree|hvac|daikin|midea|springer|carrier|comfee|gree|thinq|electrolux|elgin|fujitsu|hitachi|hisense|broadlink/.test(
            lower,
          );
        const mediaOnly =
          /renderingcontrol|avtransport|mediarenderer|mediaserver|dial-multiscreen|chromecast|roku|sonos|spotify/.test(
            lower,
          );
        const samsungAcHit =
          lower.includes('samsung') &&
          /smartthings|aircon|ac-|climate|windfree|oic|alljoyn|device:ac/.test(lower);
        const lgAcHit = lower.includes('lg') && /thinq|aircon|climate|ac/.test(lower);

        if (!strongClimateHit && !samsungAcHit && !lgAcHit) return;
        if (mediaOnly && !/aircon|air-condition|windfree|hvac|thinq/.test(lower)) return;

        const key = `${rinfo.address}:1900`;
        if (found.has(key)) return;

        let brand = 'Ar-Condicionado Smart (SSDP)';
        let protocol: ClimateScanResult['protocol'] = 'Tuya LAN';
        let scheme = 'ac';
        if (lower.includes('samsung') || lower.includes('smartthings') || lower.includes('windfree')) {
          brand = 'Samsung Smart AC / SmartThings';
          protocol = 'SmartThings API';
          scheme = 'samsung';
        } else if (lower.includes('lg') || lower.includes('thinq')) {
          brand = 'LG ThinQ AC';
          protocol = 'SmartThings API';
          scheme = 'lg-thinq';
        } else if (lower.includes('daikin')) {
          brand = 'Daikin Smart AC';
          scheme = 'daikin';
        } else if (lower.includes('midea') || lower.includes('springer') || lower.includes('carrier')) {
          brand = 'Midea / Springer / Carrier';
          scheme = 'midea';
        } else if (lower.includes('gree')) {
          brand = 'Gree AC';
          scheme = 'gree';
        } else if (lower.includes('broadlink')) {
          brand = 'Broadlink IR';
          protocol = 'Broadlink IR';
          scheme = 'broadlink';
        }

        const serverLine = text.match(/^server:\s*(.+)$/im)?.[1]?.trim();
        found.set(key, {
          ip: rinfo.address,
          port: 1900,
          latencyMs: Math.max(1, Date.now() - startedAt),
          protocol,
          brand,
          suggestedName: `${brand.split('/')[0].trim()} (${rinfo.address.split('.')[3]})`,
          endpoint: `${scheme}://${rinfo.address}`,
          note: serverLine
            ? `Detectado via SSDP/UPnP: ${serverLine.slice(0, 80)}`
            : 'Detectado via descoberta UPnP/SSDP na rede local.',
        });
      } catch {
        // ignore malformed SSDP packet
      }
    });

    const msearch = Buffer.from(
      [
        'M-SEARCH * HTTP/1.1',
        'HOST: 239.255.255.250:1900',
        'MAN: "ssdp:discover"',
        'MX: 2',
        'ST: ssdp:all',
        '',
        '',
      ].join('\r\n'),
    );

    timer = setTimeout(finish, timeoutMs + 250);

    try {
      socket.bind(0, () => {
        if (!socket || closed) return;
        try {
          socket.send(msearch, 0, msearch.length, 1900, '239.255.255.250', () => {
            // ignore multicast send errors
          });
        } catch {
          // ignore
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(finish, timeoutMs);
      });
    } catch {
      finish();
    }
  });
}

async function scanLanForClimateDevices(
  subnetPrefix: string,
): Promise<Array<Omit<ClimateScanResult, 'alreadyAdded'>>> {
  const tcpProfiles: Array<{
    port: number;
    protocol: ClimateScanResult['protocol'];
    brand: string;
    suggestedPrefix: string;
    endpointScheme: string;
    note: string;
  }> = [
    {
      port: 6668,
      protocol: 'Tuya LAN',
      brand: 'Tuya / Smart Life AC ou Controle IR',
      suggestedPrefix: 'AC Tuya',
      endpointScheme: 'tuya',
      note: 'Porta TCP 6668 aberta (protocolo local Tuya / Smart Life).',
    },
    {
      port: 6444,
      protocol: 'Tuya LAN',
      brand: 'Midea / Springer / Carrier / Comfee',
      suggestedPrefix: 'AC Midea',
      endpointScheme: 'midea',
      note: 'Porta TCP 6444 aberta (ar-condicionado Midea/Springer/Carrier).',
    },
    {
      port: 2878,
      protocol: 'SmartThings API',
      brand: 'Samsung Smart AC',
      suggestedPrefix: 'AC Samsung',
      endpointScheme: 'samsung',
      note: 'Porta TCP 2878 aberta (API local Samsung Smart AC).',
    },
    {
      port: 8888,
      protocol: 'SmartThings API',
      brand: 'Samsung WindFree / Smart AC',
      suggestedPrefix: 'AC Samsung WindFree',
      endpointScheme: 'samsung',
      note: 'Porta TCP 8888 aberta (Samsung WindFree / API local TLS).',
    },
  ];

  // Run passive Tuya UDP beacon listener (5.2s) and active broadcasts in parallel with TCP sweep
  const udpPromise = Promise.all([
    discoverBroadlinkUdp(subnetPrefix, 1800),
    discoverGreeUdp(subnetPrefix, 1800),
    discoverMideaUdp(subnetPrefix, 2000),
    discoverSsdpClimateDevices(2200),
    discoverTuyaUdp(5200),
  ]);

  const foundMap = new Map<string, Omit<ClimateScanResult, 'alreadyAdded'>>();
  const hostsBatchSize = 64;

  for (let startHost = 1; startHost <= 254; startHost += hostsBatchSize) {
    const endHost = Math.min(254, startHost + hostsBatchSize - 1);
    const probes: Array<Promise<Omit<ClimateScanResult, 'alreadyAdded'> | null>> = [];
    for (let host = startHost; host <= endHost; host++) {
      const ip = `${subnetPrefix}.${host}`;
      for (const profile of tcpProfiles) {
        probes.push(
          probeTcpPort(ip, profile.port, 850).then((latencyMs) => {
            if (latencyMs === null) return null;
            return {
              ip,
              port: profile.port,
              latencyMs,
              protocol: profile.protocol,
              brand: profile.brand,
              suggestedName: `${profile.suggestedPrefix} (${host})`,
              endpoint: `${profile.endpointScheme}://${ip}:${profile.port}`,
              note: profile.note,
            };
          }),
        );
      }
    }
    const batchResults = await Promise.all(probes);
    for (const item of batchResults) {
      if (item) {
        foundMap.set(`${item.ip}:${item.port}`, item);
      }
    }
  }

  const [broadlinkHits, greeHits, mideaHits, ssdpHits, tuyaHits] = await udpPromise;
  for (const hit of [...broadlinkHits, ...greeHits, ...mideaHits, ...ssdpHits, ...tuyaHits]) {
    const key = `${hit.ip}:${hit.port}`;
    const existing = foundMap.get(key);
    if (!existing) {
      foundMap.set(key, hit);
    } else if (!existing.mac && hit.mac) {
      // Enrich TCP hit with ID/MAC discovered via UDP broadcast
      foundMap.set(key, {
        ...existing,
        mac: hit.mac,
        brand: hit.brand || existing.brand,
        endpoint: hit.endpoint || existing.endpoint,
        note: `${existing.note ?? ''} ${hit.note ?? ''}`.trim(),
      });
    }
  }

  return Array.from(foundMap.values()).sort((a, b) => {
    const octA = Number(a.ip.split('.')[3]) || 0;
    const octB = Number(b.ip.split('.')[3]) || 0;
    return octA - octB || a.latencyMs - b.latencyMs || a.port - b.port;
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

  const cameras: CameraDevice[] = [];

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
    mosaicPlans: createDefaultMosaicPlans(cameras),
    emaps: createDefaultEmaps(cameras),
    routines,
    logs,
    storageConfig: createDefaultStorageConfig(),
    serverStartedAt: ts,
  };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
}

const DEMO_CAMERA_IDS = new Set(['cam-entrada', 'cam-sala', 'cam-varanda']);

function isUntouchedDemoCamera(cam: CameraDevice): boolean {
  if (!DEMO_CAMERA_IDS.has(cam.id)) return false;
  const url = String(cam.rtspUrl || '');
  return (
    url.includes('****@192.168.1.90') ||
    url.includes('****@192.168.1.91') ||
    url.includes('****@192.168.1.92')
  );
}

function parseStateFile(filePath: string): HubState | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HubState;
    if (parsed && Array.isArray(parsed.climate) && Array.isArray(parsed.routines)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function migrateAndSanitizeLoadedState(parsed: HubState): {state: HubState; changed: boolean} {
  let changed = false;
  if (!parsed.storageConfig) {
    parsed.storageConfig = createDefaultStorageConfig();
    changed = true;
  }

  const rawCameras = Array.isArray(parsed.cameras) ? parsed.cameras : [];
  const filteredCameras = rawCameras.filter((cam) => !isUntouchedDemoCamera(cam));
  const removedDemoIds = new Set(
    rawCameras.filter((cam) => isUntouchedDemoCamera(cam)).map((cam) => cam.id),
  );
  if (removedDemoIds.size > 0) {
    changed = true;
    console.log(`[cameras] Removidas ${removedDemoIds.size} câmera(s) de demonstração.`);
  }

  parsed.cameras = filteredCameras.map((cam) => ({
    ...cam,
    quotaGb: typeof cam.quotaGb === 'number' ? cam.quotaGb : 20,
    retentionDays: typeof cam.retentionDays === 'number' ? cam.retentionDays : 7,
    loopRecording: typeof cam.loopRecording === 'boolean' ? cam.loopRecording : true,
    ptzEnabled: typeof cam.ptzEnabled === 'boolean' ? cam.ptzEnabled : true,
    ptzPort: typeof cam.ptzPort === 'number' ? cam.ptzPort : 80,
    ptzPresets: Array.isArray(cam.ptzPresets) ? cam.ptzPresets : [],
  }));

  if (!Array.isArray(parsed.mosaicPlans) || parsed.mosaicPlans.length === 0) {
    parsed.mosaicPlans = createDefaultMosaicPlans(parsed.cameras);
    changed = true;
  } else if (removedDemoIds.size > 0) {
    parsed.mosaicPlans = parsed.mosaicPlans.map((plan) => ({
      ...plan,
      slots: plan.slots.map((slot) => (slot && removedDemoIds.has(slot) ? null : slot)),
    }));
  }

  if (!Array.isArray(parsed.emaps) || parsed.emaps.length === 0) {
    parsed.emaps = createDefaultEmaps(parsed.cameras);
    changed = true;
  } else if (removedDemoIds.size > 0) {
    parsed.emaps = parsed.emaps.map((floor) => ({
      ...floor,
      pins: floor.pins.filter((pin) => !removedDemoIds.has(pin.cameraId)),
    }));
  }

  parsed.logs = (parsed.logs ?? []).map((entry) => ({
    ...entry,
    message: maskRtspSecrets(entry.message),
    payload: maskRtspSecrets(entry.payload),
  }));

  return {state: parsed, changed};
}

function loadState(): HubState {
  ensureDataDir();

  const primary = parseStateFile(STATE_FILE);
  if (primary) {
    const {state, changed} = migrateAndSanitizeLoadedState(primary);
    if (changed) {
      saveState(state);
    } else if (state.cameras.length > 0 && !fs.existsSync(STATE_BACKUP_FILE)) {
      try {
        writeFileAtomic(STATE_BACKUP_FILE, JSON.stringify(state, null, 2));
      } catch {
        // ignore backup error
      }
    }
    return state;
  }

  // Primary state missing, empty, or corrupted — preserve corrupt file before recovering
  if (fs.existsSync(STATE_FILE)) {
    try {
      const corruptPath = path.join(DATA_DIR, `hub_state.corrupt-${Date.now()}.json`);
      fs.copyFileSync(STATE_FILE, corruptPath);
      console.warn(`[storage] hub_state.json estava vazio/corrompido; cópia salva em ${path.basename(corruptPath)}`);
    } catch {
      // ignore copy error
    }
  }

  // Automatically restore from backup if available so registered cameras are never lost
  const backup = parseStateFile(STATE_BACKUP_FILE);
  if (backup) {
    console.log('[storage] Estado restaurado automaticamente a partir de hub_state.backup.json');
    const {state} = migrateAndSanitizeLoadedState(backup);
    saveState(state);
    return state;
  }

  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state: HubState): void {
  try {
    ensureDataDir();
    const serialized = JSON.stringify(state, null, 2);
    writeFileAtomic(STATE_FILE, serialized);
    writeFileAtomic(RULES_FILE, JSON.stringify(state.routines, null, 2));
    // Maintain a protected backup copy whenever real cameras exist (or backup doesn't exist yet)
    if (state.cameras.length > 0 || !fs.existsSync(STATE_BACKUP_FILE)) {
      writeFileAtomic(STATE_BACKUP_FILE, serialized);
    }
  } catch (err) {
    console.error('[storage] Falha ao salvar estado (disco cheio ou sem permissão):', err instanceof Error ? err.message : String(err));
  }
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
    message: maskRtspSecrets(message),
    payload: maskRtspSecrets(payload),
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
  broadcastEvent('state:updated', {state: sanitizeStateForClient(hubState), log: logEntry ?? null});
}

const SMARTTHINGS_API_BASE = 'https://api.smartthings.com/v1';
const SERVER_ENV_PATH = path.resolve(__dirname, '.env');

function stripEnvQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function resolveSmartThingsToken(): {token: string; source: 'env' | 'file' | 'none'} {
  const envVal = stripEnvQuotes(process.env.SMARTTHINGS_TOKEN || '');
  if (envVal) return {token: envVal, source: 'env'};

  try {
    if (fs.existsSync(SERVER_ENV_PATH)) {
      const raw = fs.readFileSync(SERVER_ENV_PATH, 'utf8').replace(/^\uFEFF/, '');
      for (const line of raw.split(/\r?\n/)) {
        const cleaned = line.trim();
        if (!cleaned || cleaned.startsWith('#')) continue;
        const match = cleaned.match(/^(?:export\s+)?SMARTTHINGS_TOKEN\s*=\s*(.*)$/);
        if (match) {
          const val = stripEnvQuotes(match[1]);
          if (val) return {token: val, source: 'file'};
        }
      }
    }
  } catch {
    // ignore file read errors
  }

  return {token: '', source: 'none'};
}

function getSmartThingsToken(): string {
  return resolveSmartThingsToken().token;
}

function extractSmartThingsDeviceId(endpoint: string): string | null {
  const raw = String(endpoint || '').trim();
  const match = raw.match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  return match ? match[1] : null;
}

async function smartThingsFetch<T = unknown>(
  apiPath: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getSmartThingsToken();
  if (!token) {
    throw new Error(
      'SMARTTHINGS_TOKEN não configurado no servidor (.env). Adicione seu token pessoal do SmartThings e reinicie o DomusHub.',
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${SMARTTHINGS_API_BASE}${apiPath}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error(
          'Token SmartThings inválido ou expirado (HTTP 401). Gere um novo token em account.smartthings.com/tokens e atualize o .env.',
        );
      }
      if (res.status === 403) {
        throw new Error(
          'Token SmartThings sem permissão (HTTP 403). Ative os escopos r:devices:*, x:devices:* e r:locations:*.',
        );
      }
      const msg =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? JSON.stringify((parsed as {error: unknown}).error)
          : text.slice(0, 180);
      throw new Error(`SmartThings HTTP ${res.status}${msg ? `: ${msg}` : ''}`);
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tempo esgotado ao comunicar com a API do SmartThings.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface SmartThingsMappedStatus {
  power?: boolean;
  targetTemp?: number;
  ambientTemp?: number;
  humidity?: number;
  mode?: ClimateDevice['mode'];
  fanSpeed?: ClimateDevice['fanSpeed'];
  swing?: boolean;
}

function mapSmartThingsStatusToClimate(raw: unknown): SmartThingsMappedStatus {
  const result: SmartThingsMappedStatus = {};
  if (!raw || typeof raw !== 'object') return result;
  const main = (raw as {components?: {main?: Record<string, Record<string, {value?: unknown}>>}})
    .components?.main;
  if (!main) return result;

  const sw = main.switch?.switch?.value;
  if (sw === 'on' || sw === 'off') result.power = sw === 'on';

  const setpoint = main.thermostatCoolingSetpoint?.coolingSetpoint?.value;
  if (typeof setpoint === 'number' && Number.isFinite(setpoint)) {
    result.targetTemp = Math.min(30, Math.max(16, Math.round(setpoint)));
  }

  const temp = main.temperatureMeasurement?.temperature?.value;
  if (typeof temp === 'number' && Number.isFinite(temp)) {
    result.ambientTemp = Number(temp.toFixed(1));
  }

  const hum = main.relativeHumidityMeasurement?.humidity?.value;
  if (typeof hum === 'number' && Number.isFinite(hum)) {
    result.humidity = Math.round(hum);
  }

  const mode = main.airConditionerMode?.airConditionerMode?.value;
  if (typeof mode === 'string') {
    if (mode === 'cool') result.mode = 'cool';
    else if (mode === 'dry') result.mode = 'dry';
    else if (mode === 'auto') result.mode = 'auto';
    else if (mode === 'fanOnly' || mode === 'wind' || mode === 'fan') result.mode = 'fan';
  }

  const fan = main.airConditionerFanMode?.fanMode?.value;
  if (typeof fan === 'string') {
    if (fan === 'low') result.fanSpeed = 'low';
    else if (fan === 'medium' || fan === 'auto') result.fanSpeed = 'medium';
    else if (fan === 'high') result.fanSpeed = 'high';
    else if (fan === 'turbo') result.fanSpeed = 'turbo';
  }

  const osc = main.fanOscillationMode?.fanOscillationMode?.value;
  if (typeof osc === 'string') {
    result.swing = osc !== 'fixed' && osc !== 'off';
  }

  return result;
}

async function fetchSmartThingsDeviceStatus(deviceId: string): Promise<SmartThingsMappedStatus | null> {
  try {
    const raw = await smartThingsFetch<unknown>(`/devices/${deviceId}/status`);
    return mapSmartThingsStatusToClimate(raw);
  } catch {
    return null;
  }
}

const SMARTTHINGS_HISTORY_FILE = path.join(DATA_DIR, 'smartthings_history.json');

interface SmartThingsHistorySample {
  timestamp: string;
  powerWatts?: number;
  energyKwh?: number;
  deltaEnergyKwh?: number;
  savedEnergyKwh?: number;
  power?: boolean;
  targetTemp?: number;
  ambientTemp?: number;
}

function readSmartThingsHistory(): Record<string, SmartThingsHistorySample[]> {
  try {
    if (!fs.existsSync(SMARTTHINGS_HISTORY_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(SMARTTHINGS_HISTORY_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function recordSmartThingsHistorySample(
  deviceId: string,
  sample: SmartThingsHistorySample,
): SmartThingsHistorySample[] {
  const store = readSmartThingsHistory();
  const list = Array.isArray(store[deviceId]) ? store[deviceId] : [];
  const last = list[list.length - 1];
  const minIntervalMs = 5 * 60 * 1000;
  const shouldAppend =
    !last ||
    Date.now() - new Date(last.timestamp).getTime() >= minIntervalMs ||
    last.energyKwh !== sample.energyKwh ||
    last.power !== sample.power ||
    last.targetTemp !== sample.targetTemp;

  if (shouldAppend) {
    list.push(sample);
    store[deviceId] = list.slice(-720);
    try {
      fs.mkdirSync(DATA_DIR, {recursive: true});
      fs.writeFileSync(SMARTTHINGS_HISTORY_FILE, JSON.stringify(store), 'utf8');
    } catch {
      // ignore disk write errors
    }
  }
  return store[deviceId] || list;
}

function parseSmartThingsDetails(
  deviceMeta: Record<string, unknown>,
  statusRaw: unknown,
  healthRaw: unknown,
): SmartThingsDeviceDetails {
  const components = Array.isArray(deviceMeta.components)
    ? (deviceMeta.components as Array<{id?: string; capabilities?: Array<{id?: string}>}>)
    : [];
  const mainComp = components.find((c) => c.id === 'main') ?? components[0];
  const capabilities = Array.from(
    new Set(
      (components.length ? components : [mainComp])
        .flatMap((c) => (c?.capabilities || []).map((cap) => cap.id || ''))
        .filter(Boolean),
    ),
  );
  const capSet = new Set(capabilities);

  const mainStatus =
    (statusRaw as {components?: {main?: Record<string, Record<string, {value?: unknown; unit?: string}>>}})
      ?.components?.main ?? {};

  const getAttr = (cap: string, attr: string): unknown => mainStatus[cap]?.[attr]?.value;

  const sw = getAttr('switch', 'switch');
  const setpoint = getAttr('thermostatCoolingSetpoint', 'coolingSetpoint');
  const setpointRange = getAttr('thermostatCoolingSetpoint', 'coolingSetpointRange') as
    | {minimum?: number; maximum?: number}
    | undefined;
  const temp = getAttr('temperatureMeasurement', 'temperature');
  const hum = getAttr('relativeHumidityMeasurement', 'humidity');
  const mode = getAttr('airConditionerMode', 'airConditionerMode');
  const supportedModes = getAttr('airConditionerMode', 'supportedAcModes');
  const optMode = getAttr('custom.airConditionerOptionalMode', 'acOptionalMode');
  const supportedOptModes = getAttr(
    'custom.airConditionerOptionalMode',
    'supportedAcOptionalMode',
  );
  const fanMode = getAttr('airConditionerFanMode', 'fanMode');
  const supportedFanModes = getAttr('airConditionerFanMode', 'supportedAcFanModes');
  const oscMode = getAttr('fanOscillationMode', 'fanOscillationMode');
  const supportedOscModes = getAttr('fanOscillationMode', 'supportedFanOscillationModes');

  const lightingVal =
    getAttr('samsungce.airConditionerLighting', 'lighting') ??
    getAttr('samsungce.airConditionerDisplay', 'display');
  const beepVal =
    getAttr('samsungce.airConditionerBeep', 'beep') ??
    getAttr('samsungce.airConditionerBeep', 'state');
  const audioVol = getAttr('audioVolume', 'volume');
  const autoCleanVal =
    getAttr('custom.autoCleaningMode', 'autoCleaningMode') ??
    getAttr('samsungce.autoCleaningMode', 'autoCleaningMode');
  const lockVal = getAttr('samsungce.individualControlLock', 'lockState');
  const tropicalVal = getAttr(
    'custom.airConditionerTropicalNightMode',
    'acTropicalNightModeLevel',
  );
  const spiVal = getAttr('custom.spiMode', 'spiMode');
  const dndVal =
    getAttr('custom.doNotDisturbMode', 'doNotDisturb') ??
    getAttr('custom.doNotDisturb', 'doNotDisturb');
  const displayModeVal = getAttr('custom.airConditionerDisplay', 'displayMode');

  // Samsung WindFree advanced toggles from SmartThings app
  const alwaysOnVal =
    getAttr('samsungce.alwaysOnSensing', 'alwaysOn') ??
    getAttr('samsungce.alwaysOnSensing', 'alwaysOnSensing') ??
    getAttr('samsungce.alwaysOnSensing', 'state');
  const welcomeCoolingVal =
    getAttr('samsungce.welcomeCooling', 'welcomeCoolingState') ??
    getAttr('samsungce.welcomeCooling', 'welcomeCooling') ??
    getAttr('samsungce.welcomeCooling', 'state') ??
    getAttr('samsungce.welcomeCooling', 'enabled');
  const stepCoolingVal =
    getAttr('samsungce.stepCooling', 'operationRate') ??
    getAttr('samsungce.stepCooling', 'stepCooling') ??
    getAttr('samsungce.stepCooling', 'mode') ??
    getAttr('samsungce.stepCooling', 'value') ??
    getAttr('samsungce.stepCooling', 'step');
  const supportedStepCoolingRaw =
    getAttr('samsungce.stepCooling', 'supportedOperationRates') ??
    getAttr('samsungce.stepCooling', 'supportedStepCooling') ??
    getAttr('samsungce.stepCooling', 'supportedSteps') ??
    getAttr('samsungce.stepCooling', 'supportedModes');
  const powerSavingAwayVal =
    getAttr('samsungce.powerSavingWhileAway', 'powerSaving') ??
    getAttr('samsungce.powerSavingWhileAway', 'state') ??
    getAttr('samsungce.powerSavingWhileAway', 'mode');
  const energyTypeVal = getAttr('custom.energyType', 'energyType');
  const aiEnergySavingVal =
    getAttr('custom.energyType', 'energySavingOperation') ??
    getAttr('samsungce.powerSavingWhileAway', 'powerSaving');

  const selfCheckStatus = getAttr('samsungce.selfCheck', 'result') ??
    getAttr('samsungce.selfCheck', 'status');
  const selfCheckProgress = getAttr('samsungce.selfCheck', 'progress');
  const selfCheckErrorsRaw = getAttr('samsungce.selfCheck', 'errors');
  const selfCheck: SmartThingsDeviceDetails['selfCheck'] = capSet.has('samsungce.selfCheck')
    ? {
        supported: true,
        status: typeof selfCheckStatus === 'string' ? selfCheckStatus : 'ready',
        progress: typeof selfCheckProgress === 'number' ? selfCheckProgress : undefined,
        errors: Array.isArray(selfCheckErrorsRaw)
          ? selfCheckErrorsRaw.map((e) => (typeof e === 'string' ? e : JSON.stringify(e)))
          : undefined,
      }
    : undefined;

  // Energy / Power consumption
  const pcr = getAttr('powerConsumptionReport', 'powerConsumption') as
    | {
        power?: number;
        energy?: number;
        deltaEnergy?: number;
        energySaved?: number;
        start?: string;
        end?: string;
      }
    | undefined;
  const meterPower = getAttr('powerMeter', 'power');
  const meterEnergy = getAttr('energyMeter', 'energy');
  const energy: SmartThingsDeviceDetails['energy'] =
    pcr || typeof meterPower === 'number' || typeof meterEnergy === 'number' || capSet.has('custom.energyType')
      ? {
          powerWatts:
            typeof pcr?.power === 'number'
              ? Math.round(pcr.power)
              : typeof meterPower === 'number'
                ? Math.round(meterPower)
                : undefined,
          energyKwh:
            typeof pcr?.energy === 'number'
              ? Number((pcr.energy / 1000).toFixed(2))
              : typeof meterEnergy === 'number'
                ? Number(meterEnergy.toFixed(2))
                : undefined,
          deltaEnergyKwh:
            typeof pcr?.deltaEnergy === 'number'
              ? Number((pcr.deltaEnergy / 1000).toFixed(3))
              : undefined,
          savedEnergyKwh:
            typeof pcr?.energySaved === 'number'
              ? Number((pcr.energySaved / 1000).toFixed(2))
              : undefined,
          start: typeof pcr?.start === 'string' ? pcr.start : undefined,
          end: typeof pcr?.end === 'string' ? pcr.end : undefined,
          aiEnergyMode:
            aiEnergySavingVal === true ||
            aiEnergySavingVal === 'on' ||
            aiEnergySavingVal === 'enabled',
          energyType: typeof energyTypeVal === 'string' ? energyTypeVal : undefined,
        }
      : undefined;

  // Dust / microfilter maintenance
  const dfStatus = getAttr('custom.dustFilter', 'dustFilterStatus');
  const dfUsage = getAttr('custom.dustFilter', 'dustFilterUsage');
  const dfCapacity = getAttr('custom.dustFilter', 'dustFilterCapacity');
  const usagePercent =
    typeof dfUsage === 'number' && typeof dfCapacity === 'number' && dfCapacity > 0
      ? Math.min(100, Math.round((dfUsage / dfCapacity) * 100))
      : undefined;
  const filter: SmartThingsDeviceDetails['filter'] =
    typeof dfStatus === 'string' || typeof dfUsage === 'number' || capSet.has('custom.dustFilter')
      ? {
          status: typeof dfStatus === 'string' ? dfStatus : undefined,
          usageHours: typeof dfUsage === 'number' ? dfUsage : undefined,
          capacityHours: typeof dfCapacity === 'number' ? dfCapacity : undefined,
          usagePercent,
          remainingPercent: usagePercent !== undefined ? Math.max(0, 100 - usagePercent) : undefined,
          canReset: capSet.has('custom.dustFilter'),
        }
      : undefined;

  const ocf = deviceMeta.ocf as {modelNumber?: string; firmwareVersion?: string} | undefined;
  const health = healthRaw as {state?: string; lastUpdatedDate?: string} | undefined;

  return {
    deviceId: String(deviceMeta.deviceId || ''),
    name: String(deviceMeta.name || deviceMeta.label || 'Samsung AC'),
    label: String(deviceMeta.label || deviceMeta.name || 'Samsung AC'),
    manufacturerName:
      typeof deviceMeta.manufacturerName === 'string' ? deviceMeta.manufacturerName : undefined,
    model: ocf?.modelNumber || (typeof deviceMeta.deviceTypeName === 'string' ? deviceMeta.deviceTypeName : undefined),
    firmwareVersion: ocf?.firmwareVersion,
    online: health?.state ? health.state.toUpperCase() === 'ONLINE' : undefined,
    lastHealthUpdate: health?.lastUpdatedDate,
    capabilities,
    power: sw === 'on' ? true : sw === 'off' ? false : undefined,
    targetTemp: typeof setpoint === 'number' ? Math.round(setpoint) : undefined,
    minTemp: typeof setpointRange?.minimum === 'number' ? Math.round(setpointRange.minimum) : 16,
    maxTemp: typeof setpointRange?.maximum === 'number' ? Math.round(setpointRange.maximum) : 30,
    ambientTemp: typeof temp === 'number' ? Number(temp.toFixed(1)) : undefined,
    humidity: typeof hum === 'number' ? Math.round(hum) : undefined,
    mode: typeof mode === 'string' ? mode : undefined,
    supportedModes: Array.isArray(supportedModes)
      ? supportedModes.filter((x): x is string => typeof x === 'string')
      : undefined,
    optionalMode: typeof optMode === 'string' ? optMode : undefined,
    supportedOptionalModes: Array.isArray(supportedOptModes)
      ? supportedOptModes.filter((x): x is string => typeof x === 'string')
      : undefined,
    fanMode: typeof fanMode === 'string' ? fanMode : undefined,
    supportedFanModes: Array.isArray(supportedFanModes)
      ? supportedFanModes.filter((x): x is string => typeof x === 'string')
      : undefined,
    oscillationMode: typeof oscMode === 'string' ? oscMode : undefined,
    supportedOscillationModes: Array.isArray(supportedOscModes)
      ? supportedOscModes.filter((x): x is string => typeof x === 'string')
      : undefined,
    lighting: lightingVal === 'on' ? 'on' : lightingVal === 'off' ? 'off' : undefined,
    beepEnabled:
      beepVal === 'on' || beepVal === 'enabled'
        ? true
        : beepVal === 'off' || beepVal === 'disabled'
          ? false
          : typeof audioVol === 'number'
            ? audioVol > 0
            : undefined,
    autoClean: autoCleanVal === 'on' ? true : autoCleanVal === 'off' ? false : undefined,
    childLock: lockVal === 'locked' ? true : lockVal === 'unlocked' ? false : undefined,
    tropicalNightTemp: typeof tropicalVal === 'number' ? tropicalVal : undefined,
    alwaysOnSensing:
      alwaysOnVal === 'on' || alwaysOnVal === 'enabled' || alwaysOnVal === true
        ? true
        : alwaysOnVal === 'off' || alwaysOnVal === 'disabled' || alwaysOnVal === false
          ? false
          : undefined,
    welcomeCooling:
      welcomeCoolingVal === 'on' || welcomeCoolingVal === 'enabled' || welcomeCoolingVal === true
        ? true
        : welcomeCoolingVal === 'off' ||
            welcomeCoolingVal === 'disabled' ||
            welcomeCoolingVal === false
          ? false
          : undefined,
    stepCooling:
      typeof stepCoolingVal === 'number' || typeof stepCoolingVal === 'string'
        ? stepCoolingVal
        : undefined,
    supportedStepCooling: Array.isArray(supportedStepCoolingRaw)
      ? supportedStepCoolingRaw.filter(
          (x): x is number | string => typeof x === 'number' || typeof x === 'string',
        )
      : undefined,
    powerSavingWhileAway:
      powerSavingAwayVal === 'on' || powerSavingAwayVal === 'enabled'
        ? true
        : powerSavingAwayVal === 'off' || powerSavingAwayVal === 'disabled'
          ? false
          : undefined,
    selfCheck,
    spiMode: typeof spiVal === 'string' ? spiVal : undefined,
    doNotDisturb: dndVal === 'on' ? true : dndVal === 'off' ? false : undefined,
    displayMode: typeof displayModeVal === 'string' ? displayModeVal : undefined,
    energy,
    filter,
    rawStatusUpdatedAt: nowIso(),
  };
}

async function sendSmartThingsClimateCommands(
  deviceId: string,
  body: Record<string, unknown>,
): Promise<string[]> {
  const commands: Array<{
    component: string;
    capability: string;
    command: string;
    arguments?: unknown[];
  }> = [];

  if (typeof body.power === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'switch',
      command: body.power ? 'on' : 'off',
    });
  }
  if (typeof body.targetTemp === 'number') {
    const temp = Math.min(30, Math.max(16, Math.round(body.targetTemp)));
    commands.push({
      component: 'main',
      capability: 'thermostatCoolingSetpoint',
      command: 'setCoolingSetpoint',
      arguments: [temp],
    });
  }
  if (typeof body.stMode === 'string' && body.stMode.trim()) {
    commands.push({
      component: 'main',
      capability: 'airConditionerMode',
      command: 'setAirConditionerMode',
      arguments: [body.stMode.trim()],
    });
  } else if (typeof body.mode === 'string' && ['cool', 'fan', 'dry', 'auto', 'heat'].includes(body.mode)) {
    const stMode = body.mode === 'fan' ? 'wind' : body.mode;
    commands.push({
      component: 'main',
      capability: 'airConditionerMode',
      command: 'setAirConditionerMode',
      arguments: [stMode],
    });
  }
  if (typeof body.optionalMode === 'string' && body.optionalMode.trim()) {
    commands.push({
      component: 'main',
      capability: 'custom.airConditionerOptionalMode',
      command: 'setAcOptionalMode',
      arguments: [body.optionalMode.trim()],
    });
  }
  if (typeof body.fanMode === 'string' && body.fanMode.trim()) {
    commands.push({
      component: 'main',
      capability: 'airConditionerFanMode',
      command: 'setFanMode',
      arguments: [body.fanMode.trim()],
    });
  } else if (
    typeof body.fanSpeed === 'string' &&
    ['low', 'medium', 'high', 'turbo', 'auto'].includes(body.fanSpeed)
  ) {
    commands.push({
      component: 'main',
      capability: 'airConditionerFanMode',
      command: 'setFanMode',
      arguments: [body.fanSpeed],
    });
  }
  if (typeof body.oscillationMode === 'string' && body.oscillationMode.trim()) {
    commands.push({
      component: 'main',
      capability: 'fanOscillationMode',
      command: 'setFanOscillationMode',
      arguments: [body.oscillationMode.trim()],
    });
  } else if (typeof body.swing === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'fanOscillationMode',
      command: 'setFanOscillationMode',
      arguments: [body.swing ? 'vertical' : 'fixed'],
    });
  }
  if (body.lighting === 'on' || body.lighting === 'off') {
    commands.push({
      component: 'main',
      capability: 'samsungce.airConditionerLighting',
      command: body.lighting,
    });
  }
  if (typeof body.beepEnabled === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'samsungce.airConditionerBeep',
      command: body.beepEnabled ? 'on' : 'off',
    });
  }
  if (typeof body.autoClean === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'custom.autoCleaningMode',
      command: 'setAutoCleaningMode',
      arguments: [body.autoClean ? 'on' : 'off'],
    });
  }
  if (typeof body.childLock === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'samsungce.individualControlLock',
      command: body.childLock ? 'lock' : 'unlock',
    });
  }
  if (typeof body.tropicalNightTemp === 'number') {
    commands.push({
      component: 'main',
      capability: 'custom.airConditionerTropicalNightMode',
      command: 'setAcTropicalNightModeLevel',
      arguments: [Math.round(body.tropicalNightTemp)],
    });
  }
  if (typeof body.spiMode === 'string' && body.spiMode.trim()) {
    commands.push({
      component: 'main',
      capability: 'custom.spiMode',
      command: 'setSpiMode',
      arguments: [body.spiMode.trim()],
    });
  }
  if (typeof body.doNotDisturb === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'custom.doNotDisturbMode',
      command: body.doNotDisturb ? 'doNotDisturbOn' : 'doNotDisturbOff',
    });
  }
  if (body.resetDustFilter === true) {
    commands.push({
      component: 'main',
      capability: 'custom.dustFilter',
      command: 'resetDustFilter',
    });
  }
  if (typeof body.stepCooling === 'number' || typeof body.stepCooling === 'string') {
    const rate = Number(body.stepCooling);
    if (Number.isFinite(rate) && rate >= 0) {
      commands.push({
        component: 'main',
        capability: 'samsungce.stepCooling',
        command: 'setOperationRate',
        arguments: [Math.round(rate)],
      });
    }
  }
  if (typeof body.alwaysOnSensing === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'samsungce.alwaysOnSensing',
      command: body.alwaysOnSensing ? 'on' : 'off',
      arguments: ['devicePlugin'],
    });
  }
  if (typeof body.welcomeCooling === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'samsungce.welcomeCooling',
      command: 'setWelcomeCoolingState',
      arguments: [body.welcomeCooling ? 'on' : 'off'],
    });
  }
  if (typeof body.powerSavingWhileAway === 'boolean') {
    commands.push({
      component: 'main',
      capability: 'samsungce.powerSavingWhileAway',
      command: body.powerSavingWhileAway ? 'on' : 'off',
    });
  }
  if (body.startSelfCheck === true) {
    commands.push({
      component: 'main',
      capability: 'samsungce.selfCheck',
      command: 'startSelfCheck',
    });
  }
  if (body.cancelSelfCheck === true) {
    commands.push({
      component: 'main',
      capability: 'samsungce.selfCheck',
      command: 'cancelSelfCheck',
    });
  }

  if (commands.length === 0) return [];
  await smartThingsFetch(`/devices/${deviceId}/commands`, {
    method: 'POST',
    body: JSON.stringify({commands}),
  });
  return commands.map((c) => `${c.command}${c.arguments ? `(${c.arguments.join(',')})` : ''}`);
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
  ensureEmapsDir();
  const app = express();
  app.use(express.json({limit: '12mb'}));
  app.use('/emaps', express.static(EMAPS_DIR));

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
    res.json(sanitizeStateForClient(hubState));
  });

  app.get('/api/rules.json', (_req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="rules.json"');
    res.json(hubState.routines);
  });

  // Climate module
  app.get('/api/climate/subnet', (_req, res) => {
    res.json({subnet: detectLocalSubnet()});
  });

  app.post('/api/climate/scan', async (req, res) => {
    try {
      const requested = typeof req.body?.subnet === 'string' ? req.body.subnet.trim() : '';
      const subnet = requested ? normalizeSubnetPrefix(requested) : detectLocalSubnet();

      if (!subnet) {
        res.status(400).json({error: 'Sub-rede inválida. Use o formato 192.168.0 (ex.: 192.168.0 ou 192.168.0.0/24).'});
        return;
      }

      const started = Date.now();
      const hits = await scanLanForClimateDevices(subnet);
      const existingEndpoints = hubState.climate.map((d) => d.endpoint || '');
      const found: ClimateScanResult[] = hits.map((hit) => ({
        ...hit,
        alreadyAdded: existingEndpoints.some((ep) => ep.includes(hit.ip)),
      }));
      const durationMs = Date.now() - started;

      const log = appendLog(
        'Clima',
        'Scanner LAN',
        `Varredura de ar-condicionados em ${subnet}.0/24 concluída: ${found.length} dispositivo(s)`,
        `${durationMs} ms · Tuya UDP 6666/6667 + TCP 6668, Midea 6444/6445, Samsung 2878/8888, Gree UDP 7000, Broadlink UDP 80, SSDP`,
      );
      broadcastStateUpdate(log);

      res.json({
        subnet,
        scannedAt: nowIso(),
        durationMs,
        found,
      });
    } catch (err) {
      console.error('[climate/scan] Erro ao escanear rede:', err);
      const detail = err instanceof Error ? err.message : 'Erro interno ao escanear a rede.';
      res.status(500).json({error: `Falha na varredura de ar-condicionados: ${detail}`});
    }
  });

  app.get('/api/climate/smartthings/status', (_req, res) => {
    const info = resolveSmartThingsToken();
    res.json({
      configured: Boolean(info.token),
      source: info.source,
      envPath: SERVER_ENV_PATH,
    });
  });

  app.get('/api/climate/smartthings/devices', async (req, res) => {
    const info = resolveSmartThingsToken();
    if (!info.token) {
      res.status(412).json({
        configured: false,
        error: `SMARTTHINGS_TOKEN não encontrado no servidor (${SERVER_ENV_PATH}). Adicione SMARTTHINGS_TOKEN=seu_token nesse arquivo e reinicie o DomusHub.`,
      });
      return;
    }

    const showAll = req.query.all === '1' || req.query.all === 'true';

    try {
      const list = await smartThingsFetch<{
        items?: Array<{
          deviceId: string;
          name?: string;
          label?: string;
          roomId?: string;
          deviceTypeName?: string;
          manufacturerName?: string;
          ocf?: {modelNumber?: string; ocfDeviceType?: string};
          components?: Array<{
            id: string;
            capabilities?: Array<{id: string}>;
            categories?: Array<{name?: string; categoryType?: string}>;
          }>;
        }>;
      }>('/devices');

      const items = Array.isArray(list?.items) ? list.items : [];
      const existingEndpoints = hubState.climate.map((d) => d.endpoint || '');

      const isAcDevice = (item: (typeof items)[number]): boolean => {
        const allCaps = new Set(
          (item.components || []).flatMap((c) => (c.capabilities || []).map((cap) => cap.id)),
        );
        const allCats = new Set(
          (item.components || []).flatMap((c) => (c.categories || []).map((cat) => cat.name || '')),
        );
        const meta = `${item.name || ''} ${item.label || ''} ${item.deviceTypeName || ''} ${item.ocf?.ocfDeviceType || ''}`.toLowerCase();
        return (
          allCats.has('AirConditioner') ||
          allCaps.has('airConditionerMode') ||
          allCaps.has('airConditionerFanMode') ||
          allCaps.has('thermostatCoolingSetpoint') ||
          allCaps.has('custom.airConditionerOptionalMode') ||
          allCaps.has('custom.airConditionerTropicalNightMode') ||
          allCaps.has('samsungce.airConditionerLighting') ||
          /aircondition|air-condition|ar-cond|ar cond|windfree|oic\.d\.airconditioner|split/.test(meta)
        );
      };

      const selected = showAll ? items : items.filter(isAcDevice);

      const mapped = await Promise.all(
        selected.map(async (item) => {
          const acFlag = isAcDevice(item);
          const status = acFlag ? await fetchSmartThingsDeviceStatus(item.deviceId) : null;
          const displayLabel = item.label || item.name || 'Dispositivo Samsung';
          return {
            deviceId: item.deviceId,
            name: item.name || displayLabel,
            label: displayLabel,
            manufacturerName: item.manufacturerName,
            model: item.ocf?.modelNumber || item.deviceTypeName,
            endpoint: `st://device/${item.deviceId}`,
            alreadyAdded: existingEndpoints.some((ep) => ep.includes(item.deviceId)),
            isAirConditioner: acFlag,
            status: status ?? undefined,
          };
        }),
      );

      res.json({
        configured: true,
        devices: mapped,
        totalAccountDevices: items.length,
        showingAll: showAll,
        fetchedAt: nowIso(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar SmartThings API.';
      res.status(502).json({configured: true, error: msg});
    }
  });

  app.post('/api/climate/smartthings/sync', async (_req, res) => {
    if (!getSmartThingsToken()) {
      res.status(412).json({
        error: 'SMARTTHINGS_TOKEN não configurado no servidor (.env).',
      });
      return;
    }

    const targets = hubState.climate.filter(
      (d) => d.protocol === 'SmartThings API' && Boolean(extractSmartThingsDeviceId(d.endpoint)),
    );
    let updatedCount = 0;
    for (const dev of targets) {
      const deviceId = extractSmartThingsDeviceId(dev.endpoint);
      if (!deviceId) continue;
      const status = await fetchSmartThingsDeviceStatus(deviceId);
      if (!status) continue;
      if (typeof status.power === 'boolean') dev.power = status.power;
      if (typeof status.targetTemp === 'number') dev.targetTemp = status.targetTemp;
      if (typeof status.ambientTemp === 'number') dev.ambientTemp = status.ambientTemp;
      if (typeof status.humidity === 'number') dev.humidity = status.humidity;
      if (status.mode) dev.mode = status.mode;
      if (status.fanSpeed) dev.fanSpeed = status.fanSpeed;
      if (typeof status.swing === 'boolean') dev.swing = status.swing;
      dev.online = true;
      dev.updatedAt = nowIso();
      updatedCount++;
    }

    if (updatedCount > 0) {
      const log = appendLog(
        'Clima',
        'SmartThings API',
        `Status sincronizado para ${updatedCount} ar-condicionado(s) Samsung`,
        `${updatedCount}/${targets.length} unidade(s)`,
      );
      broadcastStateUpdate(log);
    }

    res.json({synced: updatedCount, total: targets.length, syncedAt: nowIso()});
  });

  app.get('/api/climate/smartthings/devices/:deviceId/details', async (req, res) => {
    if (!getSmartThingsToken()) {
      res.status(412).json({error: 'SMARTTHINGS_TOKEN não configurado no servidor (.env).'});
      return;
    }
    const deviceId = String(req.params.deviceId || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(deviceId)) {
      res.status(400).json({error: 'ID de dispositivo SmartThings inválido.'});
      return;
    }
    try {
      const [meta, status, health] = await Promise.all([
        smartThingsFetch<Record<string, unknown>>(`/devices/${deviceId}`),
        smartThingsFetch<unknown>(`/devices/${deviceId}/status`),
        smartThingsFetch<unknown>(`/devices/${deviceId}/health`).catch(() => null),
      ]);
      const details = parseSmartThingsDetails(meta || {}, status, health);

      const samples = recordSmartThingsHistorySample(deviceId, {
        timestamp: nowIso(),
        powerWatts: details.energy?.powerWatts,
        energyKwh: details.energy?.energyKwh,
        deltaEnergyKwh: details.energy?.deltaEnergyKwh,
        savedEnergyKwh: details.energy?.savedEnergyKwh,
        power: details.power,
        targetTemp: details.targetTemp,
        ambientTemp: details.ambientTemp,
      });
      if (details.energy) {
        details.energy.samples = samples;
      } else if (samples.length > 0) {
        details.energy = {samples};
      }

      // Keep local hubState card synchronized when this unit is already registered
      const existing = hubState.climate.find(
        (d) => d.protocol === 'SmartThings API' && (d.endpoint || '').includes(deviceId),
      );
      if (existing) {
        if (typeof details.power === 'boolean') existing.power = details.power;
        if (typeof details.targetTemp === 'number') existing.targetTemp = details.targetTemp;
        if (typeof details.ambientTemp === 'number') existing.ambientTemp = details.ambientTemp;
        if (typeof details.humidity === 'number') existing.humidity = details.humidity;
        if (details.mode === 'cool' || details.mode === 'dry' || details.mode === 'auto') {
          existing.mode = details.mode;
        } else if (details.mode === 'fanOnly' || details.mode === 'wind' || details.mode === 'fan') {
          existing.mode = 'fan';
        }
        if (
          details.fanMode === 'low' ||
          details.fanMode === 'medium' ||
          details.fanMode === 'high' ||
          details.fanMode === 'turbo'
        ) {
          existing.fanSpeed = details.fanMode;
        }
        if (typeof details.oscillationMode === 'string') {
          existing.swing = details.oscillationMode !== 'fixed' && details.oscillationMode !== 'off';
        }
        if (typeof details.online === 'boolean') existing.online = details.online;
        existing.updatedAt = nowIso();
        broadcastStateUpdate();
      }

      res.json(details);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar detalhes no SmartThings.';
      res.status(502).json({error: msg});
    }
  });

  app.patch('/api/climate/:id', (req, res) => {
    const device = hubState.climate.find((d) => d.id === req.params.id);
    if (!device) {
      res.status(404).json({error: 'Dispositivo de clima não encontrado'});
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.name === 'string' && body.name.trim()) {
      device.name = body.name.trim();
    }
    if (typeof body.room === 'string' && body.room.trim()) {
      device.room = body.room.trim();
    }
    device.updatedAt = nowIso();
    const log = appendLog('Clima', device.protocol, `Unidade atualizada: ${device.name}`, device.room);
    broadcastStateUpdate(log);
    res.json(device);
  });

  app.post('/api/climate/:id/command', async (req, res) => {
    const existing = hubState.climate.find((d) => d.id === req.params.id);
    if (!existing) {
      res.status(404).json({error: 'Dispositivo de clima não encontrado'});
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const stDeviceId =
      existing.protocol === 'SmartThings API'
        ? extractSmartThingsDeviceId(existing.endpoint)
        : null;

    if (stDeviceId && getSmartThingsToken()) {
      try {
        await sendSmartThingsClimateCommands(stDeviceId, body);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao enviar comando ao SmartThings.';
        appendLog('Clima', 'SmartThings API', `Falha em ${existing.name}: ${msg}`, existing.endpoint);
        res.status(502).json({error: msg});
        return;
      }
    }

    const updated = applyClimateCommand(req.params.id, body);
    res.json(updated);
  });

  app.post('/api/climate', async (req, res) => {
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

    let initialStatus: SmartThingsMappedStatus | null = null;
    if (protocol === 'SmartThings API' && getSmartThingsToken()) {
      const deviceId = extractSmartThingsDeviceId(endpoint);
      if (deviceId) {
        initialStatus = await fetchSmartThingsDeviceStatus(deviceId);
      }
    }

    const device: ClimateDevice = {
      id: createId('ac'),
      name,
      room,
      protocol,
      endpoint,
      online: true,
      power: initialStatus?.power ?? false,
      targetTemp: initialStatus?.targetTemp ?? 22,
      ambientTemp: initialStatus?.ambientTemp ?? 25.0,
      humidity: initialStatus?.humidity ?? 52,
      mode: initialStatus?.mode ?? 'cool',
      fanSpeed: initialStatus?.fanSpeed ?? 'medium',
      swing: initialStatus?.swing ?? false,
      lastCommand: initialStatus ? 'Sincronizado com SmartThings' : 'Unidade registrada',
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
    let renamedOrMoved = false;
    if (typeof body.name === 'string') {
      const nextName = body.name.trim().slice(0, 80);
      if (nextName && nextName !== cam.name) {
        cam.name = nextName;
        renamedOrMoved = true;
      }
    }
    if (typeof body.room === 'string') {
      const nextRoom = body.room.trim().slice(0, 60);
      if (nextRoom && nextRoom !== cam.room) {
        cam.room = nextRoom;
        renamedOrMoved = true;
      }
    }
    if (typeof body.resolution === 'string') {
      const nextRes = body.resolution.trim().slice(0, 30);
      if (nextRes) {
        cam.resolution = nextRes;
      }
    }
    if (renamedOrMoved) {
      let updatedEvents = false;
      for (const ev of motionEvents) {
        if (ev.cameraId === cam.id) {
          ev.cameraName = cam.name;
          ev.room = cam.room;
          updatedEvents = true;
        }
      }
      if (updatedEvents) {
        saveMotionEvents();
      }
    }
    if (typeof body.streamMode === 'string' && ['snapshot', 'hls', 'webrtc'].includes(body.streamMode)) {
      cam.streamMode = body.streamMode as CameraDevice['streamMode'];
    }
    if (typeof body.motionDetection === 'boolean') cam.motionDetection = body.motionDetection;
    if (typeof body.motionSensitivity === 'string' && ['low', 'medium', 'high'].includes(body.motionSensitivity)) {
      cam.motionSensitivity = body.motionSensitivity as MotionSensitivity;
    }
    if (typeof body.recording === 'boolean') cam.recording = body.recording;
    if (typeof body.ptzEnabled === 'boolean') cam.ptzEnabled = body.ptzEnabled;
    if (typeof body.ptzPort === 'number' && Number.isFinite(body.ptzPort)) {
      cam.ptzPort = Math.max(1, Math.min(65535, Math.round(body.ptzPort)));
    }
    const previousRtsp = cam.rtspUrl;
    if (typeof body.rtspUrl === 'string' && body.rtspUrl.trim()) {
      cam.rtspUrl = mergeRtspUrlKeepingPassword(cam.rtspUrl, body.rtspUrl.trim());
    }
    cam.lastSnapshotAt = nowIso();

    const log = appendLog(
      'Câmeras',
      cam.streamMode.toUpperCase(),
      `Câmera ${cam.name} atualizada (${cam.streamMode.toUpperCase()})`,
      maskRtspUrl(cam.rtspUrl),
    );
    if (previousRtsp !== cam.rtspUrl) {
      preferredTransport.delete(cam.id);
      lastStreamErrors.delete(cam.id);
      stopLiveStream(cam.id);
    }
    syncCameraRecorder(cam);
    syncCameraMotionDetector(cam);
    broadcastStateUpdate(log);
    res.json(sanitizeCameraForClient(cam));
  });

  // Batch record/stop all real cameras (SIM Next style)
  app.post('/api/cameras/batch-record', (req, res) => {
    const recording = Boolean(req.body?.recording);
    let affected = 0;
    for (const cam of hubState.cameras) {
      if (isConfiguredRtspUrl(cam.rtspUrl) || !recording) {
        if (cam.recording !== recording) {
          cam.recording = recording;
          syncCameraRecorder(cam);
          affected++;
        }
      }
    }
    const log = appendLog(
      'Câmeras',
      'REC',
      recording
        ? `Gravação iniciada em lote (${affected} câmera(s))`
        : `Gravação interrompida em lote (${affected} câmera(s))`,
      `recording=${recording} · affected=${affected}`,
    );
    broadcastStateUpdate(log);
    res.json({recording, affected, cameras: hubState.cameras.map(sanitizeCameraForClient)});
  });

  // Switch Intelbras/Dahua stream profile: main (subtype=0) <-> sub (subtype=1)
  app.post('/api/cameras/:id/quality', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const profile = req.body?.profile === 'sub' ? 'sub' : 'main';
    const nextSubtype = profile === 'sub' ? '1' : '0';
    if (!/subtype=[01]/i.test(cam.rtspUrl)) {
      res.status(400).json({
        error: 'Esta URL RTSP não usa parâmetro subtype=0/1 (Intelbras/Dahua). Edite a URL manualmente.',
      });
      return;
    }
    const updated = cam.rtspUrl.replace(/subtype=[01]/i, `subtype=${nextSubtype}`);
    if (updated !== cam.rtspUrl) {
      cam.rtspUrl = updated;
      stopLiveStream(cam.id);
      syncCameraRecorder(cam);
      const log = appendLog(
        'Câmeras',
        'RTSP',
        `Qualidade de ${cam.name} alterada para ${profile === 'sub' ? 'Sub-fluxo (leve)' : 'Principal (HD)'}`,
        maskRtspUrl(cam.rtspUrl),
      );
      broadcastStateUpdate(log);
    }
    res.json({profile, camera: sanitizeCameraForClient(cam)});
  });

  // Real Intelbras/Dahua CGI PTZ controller (Digest/Basic Auth without exposing credentials)
  app.post('/api/cameras/:id/ptz', async (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const action = String(req.body?.action ?? '') as PtzAction;
    const speed = Math.max(1, Math.min(8, Number(req.body?.speed) || 4));
    const presetId = Math.max(1, Math.min(255, Number(req.body?.presetId) || 1));
    const presetName =
      typeof req.body?.presetName === 'string' && req.body.presetName.trim()
        ? req.body.presetName.trim().slice(0, 40)
        : `Preset ${presetId}`;

    if (action === 'setPreset') {
      const current = Array.isArray(cam.ptzPresets) ? [...cam.ptzPresets] : [];
      const existingIdx = current.findIndex((p) => p.id === presetId);
      if (existingIdx >= 0) {
        current[existingIdx] = {id: presetId, name: presetName};
      } else {
        current.push({id: presetId, name: presetName});
      }
      current.sort((a, b) => a.id - b.id);
      cam.ptzPresets = current;
      broadcastStateUpdate(
        appendLog('Câmeras', 'PTZ', `Preset ${presetId} (${presetName}) salvo em ${cam.name}`, `preset=${presetId}`),
      );
    }

    if (!isConfiguredRtspUrl(cam.rtspUrl)) {
      res.status(422).json({
        error: 'Configure uma URL RTSP real para enviar comandos PTZ à câmera física.',
        presets: cam.ptzPresets ?? [],
      });
      return;
    }

    const parts = splitRtspUrl(cam.rtspUrl);
    if (!parts) {
      res.status(422).json({error: 'URL RTSP inválida para extrair IP da câmera.'});
      return;
    }

    const host = parts.hostPort.split(':')[0];
    const httpPort = cam.ptzPort && Number.isFinite(cam.ptzPort) ? cam.ptzPort : 80;
    const user = safeDecodeCred(parts.user);
    const pass = safeDecodeCred(parts.pass ?? '');

    const channelMatch = /[?&]channel=(\d+)/i.exec(parts.pathPart);
    const channel = channelMatch ? channelMatch[1] : '1';

    let reqPath: string;
    if (action === 'stop') {
      reqPath = `/cgi-bin/ptz.cgi?action=stop&channel=${channel}&code=Up&arg1=0&arg2=0&arg3=0`;
    } else if (action === 'gotoPreset') {
      reqPath = `/cgi-bin/ptz.cgi?action=start&channel=${channel}&code=GotoPreset&arg1=0&arg2=${presetId}&arg3=0`;
    } else if (action === 'setPreset') {
      reqPath = `/cgi-bin/ptz.cgi?action=start&channel=${channel}&code=SetPreset&arg1=0&arg2=${presetId}&arg3=0`;
    } else {
      const code = PTZ_CODE_MAP[action];
      if (!code) {
        res.status(400).json({error: 'Comando PTZ inválido.'});
        return;
      }
      const isZoomOrFocus = code.startsWith('Zoom') || code.startsWith('Focus');
      const arg1 = isZoomOrFocus ? 0 : speed;
      const arg2 = speed;
      reqPath = `/cgi-bin/ptz.cgi?action=start&channel=${channel}&code=${code}&arg1=${arg1}&arg2=${arg2}&arg3=0`;
    }

    try {
      const result = await sendIntelbrasPtzCgi(host, httpPort, user, pass, reqPath);
      if (!result.ok) {
        res.status(502).json({
          error: `Câmera respondeu HTTP ${result.status}. Verifique se o PTZ HTTP (porta ${httpPort}) está ativo.`,
          status: result.status,
          presets: cam.ptzPresets ?? [],
        });
        return;
      }
      if (action === 'gotoPreset') {
        appendLog('Câmeras', 'PTZ', `${cam.name} movida para Preset ${presetId}`, `channel=${channel}`);
        broadcastStateUpdate();
      }
      res.json({ok: true, action, channel, presets: cam.ptzPresets ?? []});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha de comunicação PTZ';
      res.status(502).json({
        error: maskRtspSecrets(message),
        presets: cam.ptzPresets ?? [],
      });
    }
  });

  // Mosaic Plans (SIM Next Views / Favoritos)
  app.post('/api/mosaics', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const layoutRaw = String(req.body?.layout ?? '2x2') as MosaicLayout;
    const layout: MosaicLayout = VALID_MOSAIC_LAYOUTS.has(layoutRaw) ? layoutRaw : '2x2';
    const slotCount = MOSAIC_SLOT_COUNTS[layout];
    const incomingSlots = Array.isArray(req.body?.slots) ? req.body.slots : [];
    const slots: Array<string | null> = Array.from({length: slotCount}, (_, idx) => {
      const val = incomingSlots[idx];
      return typeof val === 'string' && hubState.cameras.some((c) => c.id === val) ? val : null;
    });
    if (!name) {
      res.status(400).json({error: 'Informe um nome para o plano de visualização.'});
      return;
    }
    const plan: MosaicPlan = {
      id: createId('mosaic'),
      name: name.slice(0, 48),
      layout,
      slots,
      tourEnabled: Boolean(req.body?.tourEnabled),
    };
    hubState.mosaicPlans = [...(hubState.mosaicPlans ?? []), plan];
    broadcastStateUpdate(
      appendLog('Câmeras', 'MOSAICO', `Plano de visualização "${plan.name}" criado (${layout})`, `slots=${slotCount}`),
    );
    res.status(201).json(plan);
  });

  app.patch('/api/mosaics/:id', (req, res) => {
    const plans = hubState.mosaicPlans ?? [];
    const plan = plans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({error: 'Plano de visualização não encontrado.'});
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      plan.name = req.body.name.trim().slice(0, 48);
    }
    if (typeof req.body?.layout === 'string' && VALID_MOSAIC_LAYOUTS.has(req.body.layout as MosaicLayout)) {
      plan.layout = req.body.layout as MosaicLayout;
    }
    if (typeof req.body?.tourEnabled === 'boolean') {
      plan.tourEnabled = req.body.tourEnabled;
    }
    const slotCount = MOSAIC_SLOT_COUNTS[plan.layout];
    if (Array.isArray(req.body?.slots)) {
      plan.slots = Array.from({length: slotCount}, (_, idx) => {
        const val = req.body.slots[idx];
        return typeof val === 'string' && hubState.cameras.some((c) => c.id === val) ? val : null;
      });
    } else if (plan.slots.length !== slotCount) {
      plan.slots = Array.from({length: slotCount}, (_, idx) => plan.slots[idx] ?? null);
    }
    broadcastStateUpdate();
    res.json(plan);
  });

  app.delete('/api/mosaics/:id', (req, res) => {
    const plans = hubState.mosaicPlans ?? [];
    const idx = plans.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Plano de visualização não encontrado.'});
      return;
    }
    const [removed] = plans.splice(idx, 1);
    hubState.mosaicPlans = plans;
    broadcastStateUpdate(
      appendLog('Câmeras', 'MOSAICO', `Plano "${removed.name}" removido`, removed.id),
    );
    res.json({ok: true});
  });

  // E-Maps (Electronic floorplans with camera pins & FOV cones)
  app.post('/api/emaps', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({error: 'Informe um nome para o mapa.'});
      return;
    }
    const floor: EmapFloor = {
      id: createId('emap'),
      name: name.slice(0, 48),
      imageUrl: null,
      pins: [],
    };
    hubState.emaps = [...(hubState.emaps ?? []), floor];
    broadcastStateUpdate(
      appendLog('Câmeras', 'E-MAP', `Mapa "${floor.name}" criado`, floor.id),
    );
    res.status(201).json(floor);
  });

  app.patch('/api/emaps/:id', (req, res) => {
    const floor = (hubState.emaps ?? []).find((m) => m.id === req.params.id);
    if (!floor) {
      res.status(404).json({error: 'Mapa não encontrado.'});
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      floor.name = req.body.name.trim().slice(0, 48);
    }
    if (Array.isArray(req.body?.pins)) {
      const validIds = new Set(hubState.cameras.map((c) => c.id));
      floor.pins = req.body.pins
        .filter((p: unknown): p is EmapCameraPin => Boolean(p && typeof (p as EmapCameraPin).cameraId === 'string'))
        .filter((p: EmapCameraPin) => validIds.has(p.cameraId))
        .map((p: EmapCameraPin) => ({
          cameraId: p.cameraId,
          x: Math.max(0, Math.min(100, Number(p.x) || 50)),
          y: Math.max(0, Math.min(100, Number(p.y) || 50)),
          angle: ((Number(p.angle) || 0) % 360 + 360) % 360,
          fov: Math.max(20, Math.min(140, Number(p.fov) || 65)),
        }));
    }
    broadcastStateUpdate();
    res.json(floor);
  });

  app.post('/api/emaps/:id/image', (req, res) => {
    const floor = (hubState.emaps ?? []).find((m) => m.id === req.params.id);
    if (!floor) {
      res.status(404).json({error: 'Mapa não encontrado.'});
      return;
    }
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match) {
      res.status(400).json({error: 'Formato inválido. Envie uma imagem PNG, JPG ou WebP.'});
      return;
    }
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
      res.status(413).json({error: 'Imagem muito grande. Limite máximo: 8 MB.'});
      return;
    }
    ensureEmapsDir();
    deleteEmapImageFile(floor.imageUrl);
    const filename = `${floor.id}-${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(EMAPS_DIR, filename), buffer);
    floor.imageUrl = `/emaps/${filename}`;
    broadcastStateUpdate(
      appendLog('Câmeras', 'E-MAP', `Planta baixa atualizada em "${floor.name}"`, filename),
    );
    res.json(floor);
  });

  app.delete('/api/emaps/:id/image', (req, res) => {
    const floor = (hubState.emaps ?? []).find((m) => m.id === req.params.id);
    if (!floor) {
      res.status(404).json({error: 'Mapa não encontrado.'});
      return;
    }
    deleteEmapImageFile(floor.imageUrl);
    floor.imageUrl = null;
    broadcastStateUpdate();
    res.json(floor);
  });

  app.delete('/api/emaps/:id', (req, res) => {
    const emaps = hubState.emaps ?? [];
    const idx = emaps.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Mapa não encontrado.'});
      return;
    }
    const [removed] = emaps.splice(idx, 1);
    deleteEmapImageFile(removed.imageUrl);
    hubState.emaps = emaps;
    broadcastStateUpdate(
      appendLog('Câmeras', 'E-MAP', `Mapa "${removed.name}" removido`, removed.id),
    );
    res.json({ok: true});
  });

  app.use('/streams', express.static(STREAMS_DIR));

  // Streaming ao vivo MJPEG (compatível com todos os navegadores e codecs H.264/H.265)
  app.get('/api/cameras/:id/live.mjpeg', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    if (!isValidRtspUrl(cam.rtspUrl) || cam.rtspUrl.includes('****')) {
      res.status(422).json({error: 'URL RTSP não configurada para transmissão ao vivo'});
      return;
    }

    res.socket?.setNoDelay(true);
    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
      Connection: 'close',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const session = getOrStartLiveStream(cam);
    session.lastPolledAt = Date.now();
    session.clients.add(res);
    if (session.lastFrame) {
      writeMjpegFrame(res, session.lastFrame);
    }

    // IMPORTANTE: usar res.on('close'), nunca req.on('close') — no Node 18+/22+
    // req.on('close') dispara imediatamente em requisições GET, derrubando o stream.
    let detached = false;
    const detach = () => {
      if (detached) return;
      detached = true;
      session.clients.delete(res);
      scheduleLiveStreamIdleStop(cam.id);
    };
    res.on('close', detach);
    res.on('error', detach);
  });

  app.get('/api/cameras/:id/stream-status', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const session = liveStreams.get(cam.id);
    res.json({
      active: Boolean(session),
      frameCount: session?.frameCount ?? 0,
      hasFrame: Boolean(session?.lastFrame),
      lastFrameAt: session?.lastFrameAt ? new Date(session.lastFrameAt).toISOString() : null,
      clients: session?.clients.size ?? 0,
      transport: session?.transport ?? preferredTransport.get(cam.id) ?? 'tcp',
      lastError: session?.lastError ?? lastStreamErrors.get(cam.id) ?? null,
    });
  });

  // Frame JPEG ao vivo sincronizado por quadro (?since=N) direto da RAM (fluidez real, zero duplicatas)
  app.get('/api/cameras/:id/live.jpg', async (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    if (!isConfiguredRtspUrl(cam.rtspUrl)) {
      res.status(422).json({error: 'URL RTSP não configurada'});
      return;
    }
    res.socket?.setNoDelay(true);
    const session = getOrStartLiveStream(cam);
    session.lastPolledAt = Date.now();

    const sinceRaw = req.query.since;
    const sinceCount = typeof sinceRaw === 'string' && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;

    let frame: Buffer | null;
    if (!session.lastFrame) {
      frame = await waitForFirstFrame(session, 6000);
    } else if (sinceCount !== null && sinceCount === session.frameCount) {
      frame = await waitForNextFrame(session, sinceCount, 1200);
    } else {
      frame = session.lastFrame;
    }

    if (frame) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Frame-Count', String(session.frameCount));
      res.setHeader('X-Stream-Transport', session.transport);
      res.end(frame);
      return;
    }

    const reason =
      session.lastError ?? lastStreamErrors.get(cam.id) ?? 'Aguardando primeiro quadro da câmera RTSP...';
    res.status(502).json({
      error: maskRtspSecrets(reason),
      transport: session.transport,
    });
  });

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
    res.json(sanitizeCameraForClient(cam));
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
      motionSensitivity: normalizeMotionSensitivity(body.motionSensitivity),
      recording: Boolean(body.recording),
      online: true,
      imageUrl,
      lastSnapshotAt: nowIso(),
      quotaGb: Math.max(1, Number(body.quotaGb) || 20),
      retentionDays: Math.max(1, Number(body.retentionDays) || 7),
      loopRecording: body.loopRecording !== false,
    };

    const camDir = path.join(path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR), safeCameraFolderName(id));
    if (!fs.existsSync(camDir)) {
      fs.mkdirSync(camDir, {recursive: true});
    }

    hubState.cameras.push(cam);
    syncCameraRecorder(cam);
    syncCameraMotionDetector(cam);
    const log = appendLog('Câmeras', streamMode.toUpperCase(), `Nova câmera "${name}" cadastrada`, maskRtspUrl(rtspUrl));
    broadcastStateUpdate(log);
    res.status(201).json(sanitizeCameraForClient(cam));
  });

  // Storage & loop recording quota routes
  app.get('/api/storage/status', (_req, res) => {
    res.json({
      config: hubState.storageConfig,
      disk: getStorageDiskStatus(),
    });
  });

  app.get('/api/storage/disks', async (_req, res) => {
    const [disks, helperReady] = await Promise.all([detectServerStorageDisks(), isDiskHelperReady()]);
    res.json({
      scannedAt: nowIso(),
      currentDir: path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR),
      helperReady,
      setupCommand: DISK_HELPER_SETUP_CMD,
      disks,
    });
  });

  app.post('/api/storage/disks/use', async (req, res) => {
    const requestedMount = typeof req.body?.mountpoint === 'string' ? req.body.mountpoint.trim() : '';
    const autoAdjustQuota = Boolean(req.body?.autoAdjustQuota);
    if (!requestedMount) {
      res.status(400).json({error: 'Informe o ponto de montagem do disco.'});
      return;
    }

    const disks = await detectServerStorageDisks();
    const target = disks.find((d) => d.mounted && d.mountpoint === requestedMount);
    if (!target || !target.mountpoint) {
      res.status(404).json({error: 'Disco selecionado não está montado ou não foi encontrado no servidor.'});
      return;
    }
    if (target.readonly) {
      res.status(400).json({error: 'Este disco está montado como somente leitura.'});
      return;
    }

    const subDirRaw =
      typeof req.body?.subDir === 'string' && req.body.subDir.trim()
        ? req.body.subDir.trim().replace(/[^a-zA-Z0-9._-]/g, '')
        : '';
    const nextDir = target.isSystemRoot
      ? subDirRaw
        ? path.resolve(__dirname, subDirRaw)
        : DEFAULT_RECORDINGS_DIR
      : path.join(target.mountpoint, subDirRaw || 'domushub-recordings');

    if (FORBIDDEN_RECORDING_DIRS.has(nextDir)) {
      res.status(400).json({error: 'Diretório não permitido para gravações.'});
      return;
    }

    try {
      if (!fs.existsSync(nextDir)) {
        fs.mkdirSync(nextDir, {recursive: true});
      }
      const probeFile = path.join(nextDir, `.domushub-write-test-${Date.now()}`);
      fs.writeFileSync(probeFile, 'ok');
      fs.unlinkSync(probeFile);
    } catch {
      res.status(403).json({
        error: `Sem permissão de escrita em "${nextDir}". Rode no SSH: sudo mkdir -p "${nextDir}" && sudo chown -R $USER:$USER "${nextDir}"`,
      });
      return;
    }

    const {config, disk} = activateRecordingDirectory(
      nextDir,
      target.totalBytes,
      autoAdjustQuota,
      `Disco alterado para ${target.model} (${target.devicePath})`,
    );
    res.json({config, disk});
  });

  app.post('/api/storage/disks/mount', async (req, res) => {
    try {
      const devicePath = typeof req.body?.devicePath === 'string' ? req.body.devicePath.trim() : '';
      const autoAdjustQuota = Boolean(req.body?.autoAdjustQuota);
      const activate = req.body?.activate !== false;

      if (!ALLOWED_DEV_PATH_RE.test(devicePath)) {
        res.status(400).json({error: 'Dispositivo inválido.'});
        return;
      }

      const helperReady = await isDiskHelperReady();
      if (!helperReady) {
        res.status(412).json({
          error: `Liberação única ainda não foi executada no servidor. Rode: ${DISK_HELPER_SETUP_CMD}`,
        });
        return;
      }

      const serviceUser = getServiceUsername();
      if (!serviceUser || serviceUser === 'root') {
        res.status(400).json({error: 'Usuário do serviço inválido para atribuição de permissões.'});
        return;
      }

      const disks = await detectServerStorageDisks();
      const target = disks.find((d) => d.devicePath === devicePath);
      if (!target) {
        res.status(404).json({error: 'Disco não encontrado. Clique em Detectar Novo Disco novamente.'});
        return;
      }
      if (target.mounted) {
        res.status(400).json({error: 'Este disco já está montado.'});
        return;
      }
      if (target.readonly) {
        res.status(400).json({error: 'Este disco está marcado como somente leitura.'});
        return;
      }
      if (!target.hasFilesystem) {
        res.status(400).json({error: 'Este disco ainda não possui sistema de arquivos. Use Formatar e Usar.'});
        return;
      }

      const result = await runDiskHelper(['mount', devicePath, serviceUser], 60000);
      if (!result.ok || !result.recordingsDir) {
        res.status(500).json({error: result.error || 'Falha ao montar o disco.'});
        return;
      }

      if (activate) {
        if (!probeWritableDir(result.recordingsDir)) {
          res.status(403).json({
            error: `O disco foi montado em ${result.mountpoint || result.recordingsDir}, mas o serviço não tem permissão de escrita em "${result.recordingsDir}". Atualize o helper (sudo bash scripts/setup-disk-helper.sh) se o disco for NTFS/exFAT ou verifique se foi desconectado com segurança.`,
          });
          return;
        }
        const {config, disk} = activateRecordingDirectory(
          result.recordingsDir,
          target.totalBytes,
          autoAdjustQuota,
          `Disco montado e ativado: ${target.model} (${devicePath})`,
        );
        res.json({config, disk, mountpoint: result.mountpoint, persistent: Boolean(result.persistent)});
        return;
      }

      const log = appendLog(
        'Armazenamento',
        'Disco',
        `Disco montado: ${target.model} (${devicePath})`,
        `${result.mountpoint || ''} · persistente=${Boolean(result.persistent)}`,
      );
      broadcastStateUpdate(log);
      res.json({
        config: hubState.storageConfig,
        disk: getStorageDiskStatus(),
        mountpoint: result.mountpoint,
        persistent: Boolean(result.persistent),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro interno ao montar o disco.',
      });
    }
  });

  app.post('/api/storage/disks/format-mount', async (req, res) => {
    try {
      const devicePath = typeof req.body?.devicePath === 'string' ? req.body.devicePath.trim() : '';
      const confirmDevice = typeof req.body?.confirmDevice === 'string' ? req.body.confirmDevice.trim() : '';
      const rawLabel = typeof req.body?.label === 'string' ? req.body.label.trim() : 'domushub';
      const label = rawLabel.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'domushub';
      const autoAdjustQuota = Boolean(req.body?.autoAdjustQuota);
      const activate = req.body?.activate !== false;

      if (!ALLOWED_DEV_PATH_RE.test(devicePath)) {
        res.status(400).json({error: 'Dispositivo inválido.'});
        return;
      }
      if (confirmDevice !== devicePath) {
        res.status(400).json({error: 'Confirmação do dispositivo não confere.'});
        return;
      }

      const helperReady = await isDiskHelperReady();
      if (!helperReady) {
        res.status(412).json({
          error: `Liberação única ainda não foi executada no servidor. Rode: ${DISK_HELPER_SETUP_CMD}`,
        });
        return;
      }

      const serviceUser = getServiceUsername();
      if (!serviceUser || serviceUser === 'root') {
        res.status(400).json({error: 'Usuário do serviço inválido para atribuição de permissões.'});
        return;
      }

      const disks = await detectServerStorageDisks();
      const target = disks.find((d) => d.devicePath === devicePath);
      if (!target) {
        res.status(404).json({error: 'Disco não encontrado. Clique em Detectar Novo Disco novamente.'});
        return;
      }
      if (target.mounted || target.isSystemRoot) {
        res.status(400).json({error: 'Apenas discos desmontados e secundários podem ser formatados.'});
        return;
      }
      if (target.readonly) {
        res.status(400).json({error: 'Este disco está marcado como somente leitura.'});
        return;
      }

      const result = await runDiskHelper(
        ['format-mount', devicePath, serviceUser, label, '--confirm-format'],
        180000,
      );
      if (!result.ok || !result.recordingsDir) {
        res.status(500).json({error: result.error || 'Falha ao formatar e montar o disco.'});
        return;
      }

      if (activate) {
        if (!probeWritableDir(result.recordingsDir)) {
          res.status(403).json({
            error: `O disco foi formatado e montado em ${result.mountpoint || ''}, mas não há permissão de escrita em "${result.recordingsDir}".`,
          });
          return;
        }
        const {config, disk} = activateRecordingDirectory(
          result.recordingsDir,
          target.totalBytes,
          autoAdjustQuota,
          `Disco formatado (ext4) e ativado: ${target.model} (${devicePath})`,
        );
        res.json({config, disk, mountpoint: result.mountpoint, persistent: Boolean(result.persistent)});
        return;
      }

      const log = appendLog(
        'Armazenamento',
        'Disco',
        `Disco formatado (ext4) e montado: ${target.model} (${devicePath})`,
        `${result.mountpoint || ''} · label=${label}`,
      );
      broadcastStateUpdate(log);
      res.json({
        config: hubState.storageConfig,
        disk: getStorageDiskStatus(),
        mountpoint: result.mountpoint,
        persistent: Boolean(result.persistent),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro interno ao formatar o disco.',
      });
    }
  });

  app.post('/api/storage/disks/grant-access', async (req, res) => {
    try {
      const requestedMount = typeof req.body?.mountpoint === 'string' ? req.body.mountpoint.trim() : '';
      const autoAdjustQuota = Boolean(req.body?.autoAdjustQuota);
      const activate = req.body?.activate !== false;

      if (!requestedMount) {
        res.status(400).json({error: 'Informe o ponto de montagem do disco.'});
        return;
      }

      const helperReady = await isDiskHelperReady();
      if (!helperReady) {
        res.status(412).json({
          error: `Liberação única ainda não foi executada no servidor. Rode: ${DISK_HELPER_SETUP_CMD}`,
        });
        return;
      }

      const serviceUser = getServiceUsername();
      if (!serviceUser || serviceUser === 'root') {
        res.status(400).json({error: 'Usuário do serviço inválido para atribuição de permissões.'});
        return;
      }

      const disks = await detectServerStorageDisks();
      const target = disks.find((d) => d.mounted && !d.isSystemRoot && d.mountpoint === requestedMount);
      if (!target || !target.mountpoint) {
        res.status(404).json({error: 'Disco montado não encontrado ou não permitido.'});
        return;
      }
      if (target.readonly) {
        res.status(400).json({error: 'Este disco está montado como somente leitura.'});
        return;
      }

      const result = await runDiskHelper(['grant-access', target.mountpoint, serviceUser], 15000);
      if (!result.ok || !result.recordingsDir) {
        res.status(500).json({error: result.error || 'Falha ao liberar permissão de escrita no disco.'});
        return;
      }

      if (activate) {
        if (!probeWritableDir(result.recordingsDir)) {
          res.status(403).json({
            error: `Ainda não há permissão de escrita em "${result.recordingsDir}". Se o disco for NTFS/exFAT, desmonte e use Montar e Usar após atualizar o helper.`,
          });
          return;
        }
        const {config, disk} = activateRecordingDirectory(
          result.recordingsDir,
          target.totalBytes,
          autoAdjustQuota,
          `Permissão liberada e disco ativado: ${target.model} (${target.devicePath})`,
        );
        res.json({config, disk});
        return;
      }

      res.json({config: hubState.storageConfig, disk: getStorageDiskStatus()});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro interno ao liberar permissão no disco.',
      });
    }
  });

  app.patch('/api/storage/config', (req, res) => {
    const body = req.body ?? {};
    const cfg = hubState.storageConfig;
    const previousDir = cfg.recordingsDir;

    if (typeof body.recordingsDir === 'string' && body.recordingsDir.trim()) {
      const candidate = path.resolve(body.recordingsDir.trim());
      if (FORBIDDEN_RECORDING_DIRS.has(candidate)) {
        res.status(400).json({error: 'Diretório não permitido para gravações'});
        return;
      }
      try {
        if (!fs.existsSync(candidate)) {
          fs.mkdirSync(candidate, {recursive: true});
        }
        cfg.recordingsDir = candidate;
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? `Falha ao criar/acessar diretório: ${err.message}` : 'Diretório inválido',
        });
        return;
      }
    }

    if (typeof body.totalQuotaGb === 'number' && Number.isFinite(body.totalQuotaGb)) {
      cfg.totalQuotaGb = Math.max(1, Math.min(10000, Math.round(body.totalQuotaGb)));
    }
    if (typeof body.autoCleanup === 'boolean') {
      cfg.autoCleanup = body.autoCleanup;
    }
    if (typeof body.segmentMinutes === 'number' && Number.isFinite(body.segmentMinutes)) {
      cfg.segmentMinutes = Math.max(1, Math.min(120, Math.round(body.segmentMinutes)));
    }
    if (typeof body.cleanupIntervalMinutes === 'number' && Number.isFinite(body.cleanupIntervalMinutes)) {
      cfg.cleanupIntervalMinutes = Math.max(1, Math.min(1440, Math.round(body.cleanupIntervalMinutes)));
    }

    if (previousDir !== cfg.recordingsDir) {
      stopAllRecorders();
      for (const cam of hubState.cameras) {
        syncCameraRecorder(cam);
      }
    }

    const log = appendLog(
      'Armazenamento',
      'Cota Global',
      `Armazenamento atualizado: cota ${cfg.totalQuotaGb} GB · segmentos ${cfg.segmentMinutes} min`,
      `${cfg.recordingsDir} · loop=${cfg.autoCleanup ? 'auto' : 'manual'}`,
    );
    broadcastStateUpdate(log);
    res.json({config: cfg, disk: getStorageDiskStatus()});
  });

  app.patch('/api/cameras/:id/storage', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const body = req.body ?? {};
    if (typeof body.quotaGb === 'number' && Number.isFinite(body.quotaGb)) {
      cam.quotaGb = Math.max(1, Math.min(5000, Number(body.quotaGb.toFixed(1))));
    }
    if (typeof body.retentionDays === 'number' && Number.isFinite(body.retentionDays)) {
      cam.retentionDays = Math.max(1, Math.min(365, Math.round(body.retentionDays)));
    }
    if (typeof body.loopRecording === 'boolean') {
      cam.loopRecording = body.loopRecording;
    }

    const log = appendLog(
      'Armazenamento',
      'Cota Câmera',
      `${cam.name}: ${cam.quotaGb} GB · ${cam.retentionDays} dia(s) · loop ${cam.loopRecording ? 'ativo' : 'pausado'}`,
      cam.id,
    );
    broadcastStateUpdate(log);
    res.json({camera: sanitizeCameraForClient(cam), disk: getStorageDiskStatus()});
  });

  app.post('/api/storage/cleanup', (_req, res) => {
    const result = enforceStorageQuotas('manual');
    res.json(result);
  });

  app.post('/api/storage/clean-cache', (_req, res) => {
    const now = Date.now();
    const TMP_MAX_AGE_MS = 30 * 60 * 1000; // 30 min
    const CACHE_MAX_AGE_MS = 2 * 3600 * 1000; // 2 h

    const breakdown = {
      tempExports: {files: 0, bytes: 0},
      streamsCache: {files: 0, bytes: 0},
      orphanSnapshots: {files: 0, bytes: 0},
      incompleteRecordings: {files: 0, bytes: 0},
      npmCache: {files: 0, bytes: 0},
    };

    const safeRemoveFile = (filePath: string, rootDir: string): number | null => {
      const resolvedRoot = path.resolve(rootDir);
      const resolvedFile = path.resolve(filePath);
      if (!resolvedFile.startsWith(resolvedRoot + path.sep)) return null;
      try {
        const st = fs.lstatSync(resolvedFile);
        if (!st.isFile()) return null;
        const size = st.size;
        fs.unlinkSync(resolvedFile);
        return size;
      } catch {
        return null;
      }
    };

    const cleanDirRecursive = (
      dirPath: string,
      rootDir: string,
      bucket: {files: number; bytes: number},
      shouldDelete: (fullPath: string, stat: fs.Stats) => boolean,
      removeEmptySubdirs = false,
      depth = 0,
    ) => {
      if (depth > 6) return;
      const resolvedRoot = path.resolve(rootDir);
      const resolvedDir = path.resolve(dirPath);
      if (resolvedDir !== resolvedRoot && !resolvedDir.startsWith(resolvedRoot + path.sep)) return;
      let entries: fs.Dirent[];
      try {
        if (!fs.existsSync(resolvedDir)) return;
        entries = fs.readdirSync(resolvedDir, {withFileTypes: true});
      } catch {
        return;
      }
      for (const entry of entries) {
        const fullPath = path.join(resolvedDir, entry.name);
        try {
          const st = fs.lstatSync(fullPath);
          if (st.isSymbolicLink()) continue;
          if (st.isDirectory()) {
            cleanDirRecursive(fullPath, rootDir, bucket, shouldDelete, removeEmptySubdirs, depth + 1);
            if (removeEmptySubdirs) {
              try {
                if (fs.readdirSync(fullPath).length === 0) {
                  fs.rmdirSync(fullPath);
                }
              } catch {
                // ignore non-empty or busy subdir
              }
            }
          } else if (st.isFile() && shouldDelete(fullPath, st)) {
            const freed = safeRemoveFile(fullPath, rootDir);
            if (freed !== null) {
              bucket.files += 1;
              bucket.bytes += freed;
            }
          }
        } catch {
          // ignore inaccessible entry
        }
      }
    };

    // 1. Orphan DomusHub temporary export/clip/concat files in os.tmpdir() older than 30 min
    const tmpRoot = path.resolve(os.tmpdir());
    try {
      for (const name of fs.readdirSync(tmpRoot)) {
        if (!/^domushub-(range|clip|concat|snap|tmp)-/i.test(name)) continue;
        const fullPath = path.join(tmpRoot, name);
        const st = fs.lstatSync(fullPath);
        if (!st.isFile() || st.isSymbolicLink()) continue;
        if (now - st.mtimeMs < TMP_MAX_AGE_MS) continue;
        const freed = safeRemoveFile(fullPath, tmpRoot);
        if (freed !== null) {
          breakdown.tempExports.files += 1;
          breakdown.tempExports.bytes += freed;
        }
      }
    } catch {
      // ignore tmpdir scan errors
    }

    // 2. Old / orphan stream cache files inside STREAMS_DIR (skip active camera streams)
    const activeCamIds = new Set(hubState.cameras.map((c) => c.id));
    cleanDirRecursive(
      STREAMS_DIR,
      STREAMS_DIR,
      breakdown.streamsCache,
      (fullPath, st) => {
        const rel = path.relative(STREAMS_DIR, fullPath);
        const topSeg = rel.split(path.sep)[0] ?? '';
        const baseName = path.basename(fullPath).toLowerCase();
        const isOld = now - st.mtimeMs > CACHE_MAX_AGE_MS;
        const isOrphanCam =
          Boolean(topSeg) &&
          !activeCamIds.has(topSeg) &&
          !activeCamIds.has(path.basename(topSeg, path.extname(topSeg)));
        const isTempExt = baseName.endsWith('.tmp') || baseName.endsWith('.part');
        return isOld || isTempExt || isOrphanCam;
      },
      true,
    );

    // 3. Orphan motion snapshot files not referenced by any saved motion event
    const referencedSnaps = new Set<string>();
    for (const ev of motionEvents) {
      if (ev.snapshotUrl) {
        referencedSnaps.add(path.basename(ev.snapshotUrl.split('?')[0]));
      }
    }
    cleanDirRecursive(
      MOTION_SNAPSHOTS_DIR,
      MOTION_SNAPSHOTS_DIR,
      breakdown.orphanSnapshots,
      (fullPath, st) => {
        const base = path.basename(fullPath);
        if (base.endsWith('.tmp')) return now - st.mtimeMs > TMP_MAX_AGE_MS;
        const isEventMatch = motionEvents.some((ev) => base === `${ev.id}.jpg`);
        return !referencedSnaps.has(base) && !isEventMatch && now - st.mtimeMs > TMP_MAX_AGE_MS;
      },
    );

    // 4. Incomplete .tmp / .part recording leftovers older than 2h
    const recDirsToScan = new Set<string>([
      path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR),
      path.resolve(DEFAULT_RECORDINGS_DIR),
    ]);
    for (const rDir of recDirsToScan) {
      cleanDirRecursive(
        rDir,
        rDir,
        breakdown.incompleteRecordings,
        (fullPath, st) => {
          const lower = path.basename(fullPath).toLowerCase();
          return (lower.endsWith('.tmp') || lower.endsWith('.part')) && now - st.mtimeMs > CACHE_MAX_AGE_MS;
        },
      );
    }

    // 5. Safe user npm cache (~/.npm/_cacache) if writable
    const npmCacheDir = path.resolve(os.homedir(), '.npm', '_cacache');
    if (npmCacheDir.startsWith(path.resolve(os.homedir()) + path.sep)) {
      cleanDirRecursive(
        npmCacheDir,
        npmCacheDir,
        breakdown.npmCache,
        (_fullPath, st) => now - st.mtimeMs > 0,
        true,
      );
    }

    const deletedFiles =
      breakdown.tempExports.files +
      breakdown.streamsCache.files +
      breakdown.orphanSnapshots.files +
      breakdown.incompleteRecordings.files +
      breakdown.npmCache.files;
    const freedBytes =
      breakdown.tempExports.bytes +
      breakdown.streamsCache.bytes +
      breakdown.orphanSnapshots.bytes +
      breakdown.incompleteRecordings.bytes +
      breakdown.npmCache.bytes;

    const disk = getStorageDiskStatus();
    const log = appendLog(
      'Armazenamento',
      'Limpeza de Cache',
      deletedFiles > 0
        ? `Cache e temporários limpos: ${deletedFiles} arquivo(s) (${formatBytes(freedBytes)})`
        : 'Nenhum cache ou arquivo temporário antigo encontrado para remover',
      'clean-cache',
    );
    broadcastStateUpdate(log);
    res.json({deletedFiles, freedBytes, breakdown, disk});
  });

  app.delete('/api/cameras/:id/recordings', (req, res) => {
    const cam = hubState.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const resolvedDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
    const camDir = path.join(resolvedDir, safeCameraFolderName(cam.id));
    const files = collectRecordingFiles(camDir, cam.id);
    let freedBytes = 0;
    let deletedFiles = 0;
    for (const file of files) {
      const norm = path.resolve(file.fullPath);
      if (!norm.startsWith(resolvedDir + path.sep)) continue;
      try {
        fs.unlinkSync(norm);
        freedBytes += file.size;
        deletedFiles += 1;
      } catch {
        // ignore
      }
    }
    const log = appendLog(
      'Armazenamento',
      'Limpeza Manual',
      `Gravações de ${cam.name} removidas: ${deletedFiles} arquivo(s) (${formatBytes(freedBytes)})`,
      camDir,
    );
    broadcastStateUpdate(log);
    res.json({deletedFiles, freedBytes, disk: getStorageDiskStatus()});
  });

  // Recordings browsing, streaming (Range), clip trimming and range export routes
  app.get('/api/recordings', (req, res) => {
    const cameraId = typeof req.query.cameraId === 'string' ? req.query.cameraId : undefined;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json(listAllRecordings({cameraId, date, type, search}));
  });

  app.get('/api/recordings/probe', async (req, res) => {
    const cameraId = String(req.query.cameraId || '');
    const relPath = String(req.query.path || '');
    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).json({error: 'Arquivo de gravação não encontrado'});
      return;
    }
    if (!VIDEO_EXTS.has(resolved.ext)) {
      res.json({durationSeconds: null, width: null, height: null, codec: null});
      return;
    }
    const info = await probeMediaFile(resolved.fullPath);
    res.json(info);
  });

  const THUMB_CACHE_MAX = 200;
  const thumbCache = new Map<string, Buffer>();
  let activeThumbJobs = 0;

  const getThumbFromCache = (key: string): Buffer | null => {
    const hit = thumbCache.get(key);
    if (!hit) return null;
    // refresh LRU order
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
  };

  const setThumbCache = (key: string, buf: Buffer): void => {
    if (thumbCache.size >= THUMB_CACHE_MAX) {
      const oldestKey = thumbCache.keys().next().value;
      if (oldestKey) thumbCache.delete(oldestKey);
    }
    thumbCache.set(key, buf);
  };

  app.get('/api/recordings/thumbnail', (req, res) => {
    const cameraId = String(req.query.cameraId || '');
    const relPath = String(req.query.path || '');
    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).end();
      return;
    }

    if (IMAGE_EXTS.has(resolved.ext)) {
      res.setHeader('Content-Type', MIME_TYPES[resolved.ext] || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      fs.createReadStream(resolved.fullPath).pipe(res);
      return;
    }

    if (!VIDEO_EXTS.has(resolved.ext)) {
      res.status(404).end();
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved.fullPath);
    } catch {
      res.status(404).end();
      return;
    }
    if (stat.size === 0) {
      res.status(422).end();
      return;
    }

    const rawSec = Number(req.query.seconds);
    const clampedSec = Number.isFinite(rawSec) ? Math.max(0, Math.min(86400, rawSec)) : 0;
    const bucketSec = Math.floor(clampedSec / 2) * 2;
    const cacheKey = `${resolved.safeId}|${resolved.fullPath}|${stat.size}|${Math.floor(stat.mtimeMs)}|${bucketSec}`;

    const cached = getThumbFromCache(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(cached);
      return;
    }

    if (activeThumbJobs >= 2) {
      res.status(503).end();
      return;
    }

    activeThumbJobs += 1;
    let finished = false;
    const chunks: Buffer[] = [];
    const proc = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(bucketSec),
        '-i',
        resolved.fullPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=240:-2',
        '-q:v',
        '6',
        '-f',
        'image2',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ],
      {stdio: ['ignore', 'pipe', 'ignore']},
    );

    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      activeThumbJobs = Math.max(0, activeThumbJobs - 1);
      if (res.writableEnded || res.destroyed) return;
      if (!ok || chunks.length === 0) {
        res.status(422).end();
        return;
      }
      const buf = Buffer.concat(chunks);
      if (buf.length < 128) {
        res.status(422).end();
        return;
      }
      setThumbCache(cacheKey, buf);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(buf);
    };

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(false);
    }, 4500);

    req.on('close', () => {
      if (!finished) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        finish(false);
      }
    });

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (!finished) chunks.push(chunk);
    });
    proc.on('error', () => finish(false));
    proc.on('exit', (code) => finish(code === 0));
  });

  app.get('/api/recordings/stream', (req, res) => {
    const cameraId = String(req.query.cameraId || '');
    const relPath = String(req.query.path || '');
    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).json({error: 'Arquivo de gravação não encontrado'});
      return;
    }

    const stat = fs.statSync(resolved.fullPath);
    const fileSize = stat.size;
    if (fileSize === 0) {
      res.status(422).json({error: 'Arquivo de gravação vazio (0 bytes).'});
      return;
    }
    const contentType = MIME_TYPES[resolved.ext] || 'application/octet-stream';
    const range = req.headers.range;

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
      });
      fs.createReadStream(resolved.fullPath, {start, end}).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
      });
      fs.createReadStream(resolved.fullPath).pipe(res);
    }
  });

  app.get('/api/recordings/download', (req, res) => {
    const cameraId = String(req.query.cameraId || '');
    const relPath = String(req.query.path || '');
    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).json({error: 'Arquivo de gravação não encontrado'});
      return;
    }
    const downloadName = sanitizeDownloadFilename(`${resolved.safeId}_${resolved.fileName}`);
    const contentType = MIME_TYPES[resolved.ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.sendFile(resolved.fullPath);
  });

  app.post('/api/recordings/clip', async (req, res) => {
    const body = req.body ?? {};
    const cameraId = String(body.cameraId || '');
    const relPath = String(body.path || '');
    const startSeconds = Number(body.startSeconds);
    const endSeconds = Number(body.endSeconds);

    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).json({error: 'Arquivo de gravação não encontrado'});
      return;
    }
    if (!VIDEO_EXTS.has(resolved.ext)) {
      res.status(400).json({error: 'Apenas arquivos de vídeo podem ser recortados'});
      return;
    }
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
      res.status(400).json({error: 'Intervalo inválido. Defina início menor que o fim.'});
      return;
    }

    const durationSeconds = endSeconds - startSeconds;
    if (durationSeconds > 3600) {
      res.status(400).json({error: 'O trecho máximo por exportação é de 60 minutos'});
      return;
    }

    const tempOut = path.join(os.tmpdir(), `domushub-clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp4`);
    try {
      await createTrimmedClip(resolved.fullPath, tempOut, startSeconds, durationSeconds);
      const baseName = path.basename(resolved.fileName, resolved.ext);
      const downloadName = sanitizeDownloadFilename(
        `${resolved.safeId}_${baseName}_${Math.floor(startSeconds)}s-${Math.ceil(endSeconds)}s.mp4`,
      );
      const cam = hubState.cameras.find((c) => c.id === cameraId);
      const log = appendLog(
        'Armazenamento',
        'Exportação Clipe',
        `Trecho recortado de ${cam?.name ?? cameraId}: ${Math.floor(startSeconds)}s–${Math.ceil(endSeconds)}s`,
        relPath,
      );
      broadcastStateUpdate(log);

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      const stream = fs.createReadStream(tempOut);
      const cleanup = () => safeUnlink(tempOut);
      res.on('finish', cleanup);
      res.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).json({error: 'Erro ao enviar o clipe'});
      });
      stream.pipe(res);
    } catch (err) {
      safeUnlink(tempOut);
      res.status(500).json({
        error: err instanceof Error ? `Falha ao recortar vídeo: ${err.message}` : 'Falha ao recortar vídeo',
      });
    }
  });

  app.post('/api/recordings/export-range', async (req, res) => {
    const body = req.body ?? {};
    const cameraId = String(body.cameraId || '');
    const date = String(body.date || '');
    const startTime = String(body.startTime || '');
    const endTime = String(body.endTime || '');

    const cam = hubState.cameras.find((c) => c.id === cameraId);
    if (!cam) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
      res.status(400).json({error: 'Informe data (AAAA-MM-DD) e horários (HH:MM) válidos'});
      return;
    }

    const [y, m, d] = date.split('-').map(Number);
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    const rangeStartMs = new Date(y, m - 1, d, sh, sm, 0, 0).getTime();
    const rangeEndMs = new Date(y, m - 1, d, eh, em, 59, 999).getTime();

    if (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs) || rangeEndMs <= rangeStartMs) {
      res.status(400).json({error: 'O horário final deve ser posterior ao inicial'});
      return;
    }
    if (rangeEndMs - rangeStartMs > 2 * 3600 * 1000) {
      res.status(400).json({error: 'O intervalo máximo por exportação é de 2 horas'});
      return;
    }

    const resolvedDir = path.resolve(hubState.storageConfig.recordingsDir || DEFAULT_RECORDINGS_DIR);
    const camDir = path.join(resolvedDir, safeCameraFolderName(cam.id));
    const fallbackDurMs = Math.max(60, (hubState.storageConfig.segmentMinutes || 15) * 60) * 1000;

    const candidates = collectRecordingFiles(camDir, cam.id)
      .filter((f) => VIDEO_EXTS.has(path.extname(f.fullPath).toLowerCase()))
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    const overlapping: Array<{fullPath: string; startMs: number; endMs: number}> = [];
    for (const file of candidates) {
      // Quick pre-filter: skip files modified far before range start or long after range end
      if (file.mtimeMs < rangeStartMs - 1000) continue;
      if (file.mtimeMs > rangeEndMs + fallbackDurMs * 2) continue;

      const probe = await probeMediaFile(file.fullPath);
      const durMs = probe.durationSeconds ? probe.durationSeconds * 1000 : fallbackDurMs;
      const segEndMs = file.mtimeMs;
      const segStartMs = segEndMs - durMs;

      if (segEndMs >= rangeStartMs && segStartMs <= rangeEndMs) {
        overlapping.push({fullPath: file.fullPath, startMs: segStartMs, endMs: segEndMs});
      }
    }

    if (overlapping.length === 0) {
      res.status(404).json({
        error: `Nenhum segmento de vídeo encontrado para ${cam.name} em ${date} entre ${startTime} e ${endTime}.`,
      });
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tempOut = path.join(os.tmpdir(), `domushub-range-${stamp}.mp4`);
    const listFile = path.join(os.tmpdir(), `domushub-concat-${stamp}.txt`);

    try {
      const firstSegStart = overlapping[0].startMs;
      const trimStartSec = Math.max(0, (rangeStartMs - firstSegStart) / 1000);
      const totalSpanSec = Math.max(1, (rangeEndMs - Math.max(rangeStartMs, firstSegStart)) / 1000);

      if (overlapping.length === 1) {
        await createTrimmedClip(overlapping[0].fullPath, tempOut, trimStartSec, totalSpanSec);
      } else {
        await createConcatenatedClip(
          overlapping.map((s) => s.fullPath),
          listFile,
          tempOut,
          trimStartSec,
          totalSpanSec,
        );
      }

      const downloadName = sanitizeDownloadFilename(
        `${safeCameraFolderName(cam.id)}_${date}_${startTime.replace(':', 'h')}-${endTime.replace(':', 'h')}.mp4`,
      );
      const log = appendLog(
        'Armazenamento',
        'Exportação Intervalo',
        `Intervalo exportado de ${cam.name}: ${date} ${startTime}–${endTime} (${overlapping.length} seg.)`,
        downloadName,
      );
      broadcastStateUpdate(log);

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      const stream = fs.createReadStream(tempOut);
      const cleanup = () => {
        safeUnlink(tempOut);
        safeUnlink(listFile);
      };
      res.on('finish', cleanup);
      res.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).json({error: 'Erro ao enviar exportação'});
      });
      stream.pipe(res);
    } catch (err) {
      safeUnlink(tempOut);
      safeUnlink(listFile);
      res.status(500).json({
        error: err instanceof Error ? `Falha ao exportar intervalo: ${err.message}` : 'Falha ao exportar intervalo',
      });
    }
  });

  app.delete('/api/recordings/file', (req, res) => {
    const cameraId = String(req.query.cameraId || req.body?.cameraId || '');
    const relPath = String(req.query.path || req.body?.path || '');
    const resolved = resolveSafeRecordingPath(cameraId, relPath);
    if (!resolved) {
      res.status(404).json({error: 'Arquivo de gravação não encontrado'});
      return;
    }

    let freedBytes = 0;
    try {
      freedBytes = fs.statSync(resolved.fullPath).size;
      fs.unlinkSync(resolved.fullPath);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? `Falha ao excluir arquivo: ${err.message}` : 'Falha ao excluir arquivo',
      });
      return;
    }

    const cam = hubState.cameras.find((c) => c.id === cameraId);
    const log = appendLog(
      'Armazenamento',
      'Exclusão Manual',
      `Arquivo removido de ${cam?.name ?? cameraId}: ${resolved.fileName} (${formatBytes(freedBytes)})`,
      relPath,
    );
    broadcastStateUpdate(log);
    res.json({deleted: relPath, freedBytes, disk: getStorageDiskStatus()});
  });

  app.delete('/api/cameras/:id', (req, res) => {
    const idx = hubState.cameras.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Câmera não encontrada'});
      return;
    }
    const [removed] = hubState.cameras.splice(idx, 1);
    stopLiveStream(removed.id);
    preferredTransport.delete(removed.id);
    lastStreamErrors.delete(removed.id);
    stopCameraRecorder(removed.id);
    stopCameraMotionDetector(removed.id);
    const log = appendLog('Câmeras', removed.streamMode.toUpperCase(), `Câmera "${removed.name}" removida`, removed.id);
    broadcastStateUpdate(log);
    res.json({deleted: removed.id});
  });

  // Motion detection events API
  app.get('/api/motion/events', (req, res) => {
    const camId = typeof req.query.cameraId === 'string' ? req.query.cameraId.trim() : '';
    const categoryRaw = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 120;
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(300, Math.round(limitRaw))) : 120;
    let list = camId ? motionEvents.filter((e) => e.cameraId === camId) : motionEvents;
    if (categoryRaw && VALID_MOTION_CATEGORIES.has(categoryRaw as MotionCategory)) {
      const cat = categoryRaw as MotionCategory;
      list = list.filter((e) => e.category === cat || e.categories?.includes(cat));
    }
    res.json({
      total: list.length,
      events: list.slice(0, limit),
    });
  });

  app.get('/api/motion/classify/status', (_req, res) => {
    const pendingCount = motionEvents.filter(
      (e) => Boolean(e.snapshotUrl) && e.classificationStatus !== 'classified',
    ).length;
    res.json({
      running: motionClassifyRunning,
      queued: motionClassifyQueue.length,
      processed: motionClassifyProcessed,
      total: motionClassifyTotal,
      pendingCount,
      modelReady: detectorReady,
      modelError: detectorError,
    });
  });

  app.post('/api/motion/classify-pending', (req, res) => {
    const force = Boolean(req.body?.force);
    const targets = motionEvents
      .filter((e) => Boolean(e.snapshotUrl) && (force || e.classificationStatus !== 'classified'))
      .map((e) => e.id);
    if (force) {
      for (const e of motionEvents) {
        if (e.snapshotUrl) e.classificationStatus = 'pending';
      }
      saveMotionEvents();
    }
    const enqueued = enqueueMotionClassification(targets);
    res.json({
      enqueued,
      queued: motionClassifyQueue.length,
      total: targets.length,
      running: motionClassifyRunning,
      modelError: detectorError,
    });
  });

  app.patch('/api/motion/events/:id/category', (req, res) => {
    const ev = motionEvents.find((e) => e.id === req.params.id);
    if (!ev) {
      res.status(404).json({error: 'Evento não encontrado'});
      return;
    }
    const cat = String(req.body?.category || '').trim() as MotionCategory;
    if (!VALID_MOTION_CATEGORIES.has(cat)) {
      res.status(400).json({error: 'Categoria inválida'});
      return;
    }
    ev.category = cat;
    ev.categories = [cat];
    ev.classificationStatus = 'classified';
    saveMotionEvents();
    broadcastStateUpdate();
    res.json({event: ev});
  });

  app.get('/api/motion/events/:id/snapshot', (req, res) => {
    const filePath = resolveMotionSnapshotPath(req.params.id);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({error: 'Snapshot não encontrado'});
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath);
  });

  app.delete('/api/motion/events/:id', (req, res) => {
    const idx = motionEvents.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Evento não encontrado'});
      return;
    }
    const [removed] = motionEvents.splice(idx, 1);
    deleteMotionSnapshotFile(removed.id);
    saveMotionEvents();
    broadcastStateUpdate();
    res.json({deleted: removed.id});
  });

  app.delete('/api/motion/events', (req, res) => {
    const camId = typeof req.query.cameraId === 'string' ? req.query.cameraId.trim() : '';
    const removed = camId
      ? motionEvents.filter((e) => e.cameraId === camId)
      : [...motionEvents];
    for (const ev of removed) {
      deleteMotionSnapshotFile(ev.id);
    }
    motionEvents = camId ? motionEvents.filter((e) => e.cameraId !== camId) : [];
    saveMotionEvents();
    const log = appendLog(
      'Câmeras',
      'Movimento',
      camId ? 'Histórico de movimento da câmera limpo' : 'Histórico de detecções de movimento limpo',
      `${removed.length} evento(s) removido(s)`,
    );
    broadcastStateUpdate(log);
    res.json({cleared: removed.length});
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
    res.json({executed, state: sanitizeStateForClient(hubState)});
  });

  // Frontend serving (Vite dev middleware or static dist/)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, {index: false}));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
  const wss = new WebSocketServer({noServer: true});
  const wssLive = new WebSocketServer({noServer: true, perMessageDeflate: false});

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/live') {
      if ('setNoDelay' in socket && typeof socket.setNoDelay === 'function') {
        socket.setNoDelay(true);
      }
      wssLive.handleUpgrade(request, socket, head, (ws) => {
        wssLive.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    ws.send(JSON.stringify({type: 'state:init', data: {state: sanitizeStateForClient(hubState)}, timestamp: nowIso()}));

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

  wssLive.on('connection', (ws) => {
    wsLiveSubscriptions.set(ws, new Set());

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {type?: string; cameraIds?: unknown; cameraId?: unknown};
        if (msg.type === 'subscribe' && Array.isArray(msg.cameraIds)) {
          const prevSubs = wsLiveSubscriptions.get(ws) ?? new Set<string>();
          const nextSubs = new Set<string>();
          const ids = msg.cameraIds.filter((id): id is string => typeof id === 'string').slice(0, 32);

          for (const camId of ids) {
            const cam = hubState.cameras.find((c) => c.id === camId);
            if (!cam || !isConfiguredRtspUrl(cam.rtspUrl)) continue;
            nextSubs.add(cam.id);
            const session = getOrStartLiveStream(cam);
            session.lastPolledAt = Date.now();
            if (session.lastFrame && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < WS_LIVE_MAX_BUFFERED_BYTES) {
              ws.send(encodeLiveFramePacket(cam.id, session.frameCount, session.lastFrame), {binary: true});
            }
          }

          wsLiveSubscriptions.set(ws, nextSubs);
          for (const oldId of prevSubs) {
            if (!nextSubs.has(oldId)) {
              scheduleLiveStreamIdleStop(oldId);
            }
          }
        } else if (msg.type === 'restart' && typeof msg.cameraId === 'string') {
          const cam = hubState.cameras.find((c) => c.id === msg.cameraId);
          if (cam && isConfiguredRtspUrl(cam.rtspUrl)) {
            stopLiveStream(cam.id);
            getOrStartLiveStream(cam);
          }
        }
      } catch {
        // ignore malformed messages
      }
    });

    const cleanupLiveWs = () => {
      const subs = wsLiveSubscriptions.get(ws);
      wsLiveSubscriptions.delete(ws);
      if (subs) {
        for (const camId of subs) {
          scheduleLiveStreamIdleStop(camId);
        }
      }
    };
    ws.on('close', cleanupLiveWs);
    ws.on('error', cleanupLiveWs);
  });

  setInterval(runSchedulerTick, 15000);
  setInterval(runRecorderWatchdog, 20000);
  setInterval(runMotionWatchdog, 30000);
  if (hubState.storageConfig.autoCleanup) {
    enforceStorageQuotas('auto');
  }
  setInterval(() => {
    if (hubState.storageConfig.autoCleanup) {
      enforceStorageQuotas('auto');
    }
  }, 60 * 1000);

  const handleShutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[server] ${signal} recebido — finalizando gravações com segurança...`);
    stopAllLiveStreams();
    stopAllMotionDetectors();
    await stopAllRecordersGracefully(3500);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });

  for (const cam of hubState.cameras) {
    syncCameraRecorder(cam);
    syncCameraMotionDetector(cam);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`DomusHub Local Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
