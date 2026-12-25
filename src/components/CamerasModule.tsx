import {
  Bell,
  Bike,
  Camera,
  Car,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Film,
  Grid2x2,
  HelpCircle,
  LayoutGrid,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Motorbike,
  Pause,
  PawPrint,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScanSearch,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  User,
  Video,
  X,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useRef, useState} from 'react';
import {
  MOTION_CATEGORY_META,
  MOTION_CATEGORY_ORDER,
  isMotionCategory,
} from '../lib/motionCategories';
import type {
  CameraDevice,
  CameraScanResult,
  EmapCameraPin,
  EmapFloor,
  HubLogEntry,
  MosaicLayout,
  MosaicPlan,
  MotionCategory,
  MotionEvent,
  MotionSensitivity,
  PtzAction,
  PtzPreset,
  StreamMode,
} from '../types/hub';
import {EmapPanel} from './EmapPanel';
import {PtzPanel} from './PtzPanel';

const MOTION_CATEGORY_ICONS: Record<MotionCategory, typeof User> = {
  person: User,
  car: Car,
  bicycle: Bike,
  motorcycle: Motorbike,
  animal: PawPrint,
  other: HelpCircle,
};

interface CamerasModuleProps {
  cameras: CameraDevice[];
  mosaicPlans: MosaicPlan[];
  emaps: EmapFloor[];
  motionEvents?: MotionEvent[];
  eventLogs: HubLogEntry[];
  busyIds: Record<string, boolean>;
  onDeleteMotionEvent?: (id: string) => void;
  onClearMotionEvents?: (cameraId?: string) => void;
  onGetMotionSnapshotUrl?: (path: string) => string;
  onClassifyPendingMotion?: (force?: boolean) => Promise<unknown>;
  onUpdateMotionCategory?: (eventId: string, category: MotionCategory) => Promise<unknown>;
  onFetchMotionClassifyStatus?: () => Promise<{
    running: boolean;
    queued: number;
    processed: number;
    total: number;
    pendingCount: number;
    modelReady: boolean;
    modelError: string | null;
  }>;
  showAddModal: boolean;
  onOpenAddModal: () => void;
  onCloseAddModal: () => void;
  onUpdateConfig: (id: string, payload: Record<string, unknown>) => void;
  onCaptureSnapshot: (id: string) => void;
  onGetLiveFrameUrl: (id: string, timestamp: number, sinceFrame?: number) => string;
  onGetLiveWsUrl?: () => string;
  onAddCamera: (payload: {
    name: string;
    room: string;
    rtspUrl: string;
    streamMode: StreamMode;
    resolution: string;
    motionDetection: boolean;
    recording: boolean;
    quotaGb?: number;
    retentionDays?: number;
    loopRecording?: boolean;
  }) => Promise<void>;
  onDeleteCamera: (id: string) => void;
  onBatchRecord: (recording: boolean) => Promise<unknown>;
  onSwitchQuality: (id: string, profile: 'main' | 'sub') => Promise<unknown>;
  onSendPtz: (
    id: string,
    payload: {action: PtzAction; speed?: number; presetId?: number; presetName?: string},
  ) => Promise<{ok?: boolean; error?: string; presets?: PtzPreset[]}>;
  onCreateMosaic: (payload: {
    name: string;
    layout: MosaicLayout;
    slots: Array<string | null>;
    tourEnabled?: boolean;
  }) => Promise<unknown>;
  onUpdateMosaic: (
    id: string,
    payload: {
      name?: string;
      layout?: MosaicLayout;
      slots?: Array<string | null>;
      tourEnabled?: boolean;
    },
  ) => Promise<unknown>;
  onDeleteMosaic: (id: string) => Promise<unknown>;
  onCreateEmap: (name: string) => Promise<unknown>;
  onUpdateEmap: (id: string, payload: {name?: string; pins?: EmapCameraPin[]}) => Promise<unknown>;
  onDeleteEmap: (id: string) => Promise<unknown>;
  onUploadEmapImage: (id: string, dataUrl: string) => Promise<unknown>;
  onDeleteEmapImage: (id: string) => Promise<unknown>;
  onGetSuggestedSubnet: () => Promise<string>;
  onScanNetwork: (subnet?: string) => Promise<CameraScanResult>;
  onViewRecordings?: (cameraId: string) => void;
  onOpenMotionInTimeline?: (event: MotionEvent) => void;
  activeTab?: MonitorTab;
  onChangeTab?: (tab: MonitorTab) => void;
  recordingsContent?: ReactNode;
}

export type MonitorTab = 'mosaic' | 'cards' | 'recordings' | 'emap' | 'events';

const LAYOUT_OPTIONS: Array<{id: MosaicLayout; label: string; count: number}> = [
  {id: '1x1', label: '1×1', count: 1},
  {id: '2x2', label: '2×2', count: 4},
  {id: '1+5', label: '1+5', count: 6},
  {id: '3x3', label: '3×3', count: 9},
  {id: '4x4', label: '4×4', count: 16},
];

const RTSP_PRESETS: Array<{label: string; user: string; path: string}> = [
  {label: 'Tapo / TP-Link', user: 'usuario', path: '/stream1'},
  {label: 'Intelbras / Dahua', user: 'admin', path: '/cam/realmonitor?channel=1&subtype=0'},
  {label: 'Intelbras Sub-fluxo', user: 'admin', path: '/cam/realmonitor?channel=1&subtype=1'},
  {label: 'Hikvision', user: 'admin', path: '/Streaming/Channels/101'},
  {label: 'Yoosee / ICSee', user: 'admin', path: '/onvif1'},
];

const STREAM_LABELS: Record<StreamMode, string> = {
  snapshot: 'Snapshots',
  hls: 'HLS (.m3u8)',
  webrtc: 'WebRTC',
};

function isRealRtspUrl(url: string): boolean {
  return /^rtsps?:\/\//i.test(url) && !url.includes('****');
}

function isRealRtspCamera(cam: CameraDevice): boolean {
  if (typeof cam.hasCredentials === 'boolean') return cam.hasCredentials;
  return isRealRtspUrl(cam.rtspUrl);
}

function getIntelbrasProfile(url: string): 'main' | 'sub' | null {
  if (/subtype=0/i.test(url)) return 'main';
  if (/subtype=1/i.test(url)) return 'sub';
  return null;
}

function maskRtspUrlDisplay(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(rtsps?:\/\/)(.+)$/i.exec(trimmed);
  if (!match) return raw;
  const [, scheme, rest] = match;
  const slashIdx = rest.indexOf('/');
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const pathPart = slashIdx === -1 ? '' : rest.slice(slashIdx);
  const lastAt = authority.lastIndexOf('@');
  if (lastAt === -1) return raw;
  const userInfo = authority.slice(0, lastAt);
  const hostPort = authority.slice(lastAt + 1);
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) return raw;
  return `${scheme}${userInfo.slice(0, colonIdx)}:****@${hostPort}${pathPart}`;
}

export function CamerasModule({
  cameras,
  mosaicPlans,
  emaps,
  motionEvents = [],
  eventLogs,
  busyIds,
  showAddModal,
  onOpenAddModal,
  onCloseAddModal,
  onUpdateConfig,
  onCaptureSnapshot,
  onGetLiveFrameUrl,
  onGetLiveWsUrl,
  onAddCamera,
  onDeleteCamera,
  onDeleteMotionEvent,
  onClearMotionEvents,
  onGetMotionSnapshotUrl,
  onClassifyPendingMotion,
  onUpdateMotionCategory,
  onFetchMotionClassifyStatus,
  onBatchRecord,
  onSwitchQuality,
  onSendPtz,
  onCreateMosaic,
  onUpdateMosaic,
  onDeleteMosaic,
  onCreateEmap,
  onUpdateEmap,
  onDeleteEmap,
  onUploadEmapImage,
  onDeleteEmapImage,
  onGetSuggestedSubnet,
  onScanNetwork,
  onViewRecordings,
  onOpenMotionInTimeline,
  activeTab: controlledTab,
  onChangeTab,
  recordingsContent,
}: CamerasModuleProps) {
  const [internalTab, setInternalTab] = useState<MonitorTab>('mosaic');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: MonitorTab) => {
    if (onChangeTab) {
      onChangeTab(tab);
    } else {
      setInternalTab(tab);
    }
  };
  const [clockText, setClockText] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR'),
  );
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [liveRetryKeys, setLiveRetryKeys] = useState<Record<string, number>>({});
  const liveWsRef = useRef<WebSocket | null>(null);
  const [liveBlobUrls, setLiveBlobUrls] = useState<Record<string, string>>({});
  const [liveMeta, setLiveMeta] = useState<
    Record<string, {frameCount: number; transport: string; active: boolean}>
  >({});
  const [streamErrors, setStreamErrors] = useState<Record<string, string | null>>({});
  const [motionCamFilter, setMotionCamFilter] = useState<string>('all');
  const [motionCategoryFilter, setMotionCategoryFilter] = useState<'all' | 'unclassified' | MotionCategory>('all');
  const [classifyStatus, setClassifyStatus] = useState<{
    running: boolean;
    queued: number;
    processed: number;
    total: number;
    pendingCount: number;
    modelReady: boolean;
    modelError: string | null;
  } | null>(null);
  const [previewMotionEvent, setPreviewMotionEvent] = useState<MotionEvent | null>(null);
  const blobUrlsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (activeTab !== 'events' || !onFetchMotionClassifyStatus) return;
    let cancelled = false;
    const poll = () => {
      onFetchMotionClassifyStatus()
        .then((st) => {
          if (!cancelled) setClassifyStatus(st);
        })
        .catch(() => {
          // ignore transient error
        });
    };
    poll();
    const timer = window.setInterval(poll, classifyStatus?.running ? 1200 : 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeTab, classifyStatus?.running, onFetchMotionClassifyStatus]);

  useEffect(() => {
    if (!previewMotionEvent) return;
    const updated = motionEvents.find((e) => e.id === previewMotionEvent.id);
    if (updated && updated !== previewMotionEvent) {
      setPreviewMotionEvent(updated);
    }
  }, [motionEvents, previewMotionEvent]);

  // SIM Next Mosaic & Tour state
  const [layout, setLayout] = useState<MosaicLayout>('2x2');
  const [mosaicSlots, setMosaicSlots] = useState<Array<string | null>>(() =>
    Array.from({length: 4}, (_, i) => cameras[i]?.id ?? null),
  );
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(0);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [showDeviceTree, setShowDeviceTree] = useState(true);
  const [showSavePlanModal, setShowSavePlanModal] = useState(false);
  const [planNameDraft, setPlanNameDraft] = useState('');
  const [tourActive, setTourActive] = useState(false);
  const [tourIntervalSec, setTourIntervalSec] = useState(10);
  const [tourMode, setTourMode] = useState<'pages' | 'plans'>('pages');
  const [tourPage, setTourPage] = useState(0);
  const [tourProgress, setTourProgress] = useState(0);
  const [isWallFullscreen, setIsWallFullscreen] = useState(false);
  const wallRef = useRef<HTMLDivElement | null>(null);

  // Fullscreen + PTZ + Digital Zoom/Pan state
  const [fullscreenCamId, setFullscreenCamId] = useState<string | null>(null);
  const [showPtzDrawer, setShowPtzDrawer] = useState(true);
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [panOffset, setPanOffset] = useState<{x: number; y: number}>({x: 0, y: 0});
  const panDragRef = useRef<{startX: number; startY: number; origX: number; origY: number} | null>(
    null,
  );

  // RTSP edit / Scan / Create state
  const [editingRtspId, setEditingRtspId] = useState<string | null>(null);
  const [rtspDraft, setRtspDraft] = useState<string>('');
  const [editingMetaId, setEditingMetaId] = useState<string | null>(null);
  const [editNameDraft, setEditNameDraft] = useState<string>('');
  const [editRoomDraft, setEditRoomDraft] = useState<string>('');
  const [showScanModal, setShowScanModal] = useState(false);
  const [subnetInput, setSubnetInput] = useState('192.168.0');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<CameraScanResult | null>(null);

  const [newName, setNewName] = useState('');
  const [newRoom, setNewRoom] = useState('Portão Social');
  const [newRtspUrl, setNewRtspUrl] = useState('rtsp://admin:senha@192.168.0.95:554/stream1');
  const [newStreamMode, setNewStreamMode] = useState<StreamMode>('hls');
  const [newResolution, setNewResolution] = useState('1920×1080');
  const [newMotion, setNewMotion] = useState(true);
  const [newRecording, setNewRecording] = useState(false);
  const [newQuotaGb, setNewQuotaGb] = useState('20');
  const [newRetentionDays, setNewRetentionDays] = useState('7');
  const [newLoopRecording, setNewLoopRecording] = useState(true);

  const slotCount = LAYOUT_OPTIONS.find((o) => o.id === layout)?.count ?? 4;

  // Keep slots valid when camera list changes
  useEffect(() => {
    setMosaicSlots((prev) => {
      const validIds = new Set(cameras.map((c) => c.id));
      const next = Array.from({length: slotCount}, (_, idx) => {
        const val = prev[idx];
        return val && validIds.has(val) ? val : null;
      });
      if (next.every((v) => v === null) && cameras.length > 0) {
        return Array.from({length: slotCount}, (_, idx) => cameras[idx]?.id ?? null);
      }
      return next;
    });
  }, [cameras, slotCount]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString('pt-BR'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Track browser fullscreen state
  useEffect(() => {
    const handleFs = () => {
      setIsWallFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFs);
    return () => document.removeEventListener('fullscreenchange', handleFs);
  }, []);

  // Reset digital zoom/pan when changing fullscreen camera
  useEffect(() => {
    setDigitalZoom(1);
    setPanOffset({x: 0, y: 0});
  }, [fullscreenCamId]);

  // Limpa Blob URLs ao desmontar
  useEffect(() => {
    return () => {
      for (const url of Object.values(blobUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      blobUrlsRef.current = {};
    };
  }, []);

  // Streaming ao vivo multiplexado via WebSocket binário (/ws/live) — evita o limite de
  // 6 conexões HTTP/1.1 do navegador (que causava engasgos e saltos em câmeras extras).
  // Faz pré-decodificação da imagem e agrupa atualizações via requestAnimationFrame.
  const camerasSignature = cameras
    .map(
      (c) =>
        `${c.id}:${c.streamMode}:${isRealRtspCamera(c) ? '1' : '0'}:${liveRetryKeys[c.id] ?? 0}`,
    )
    .join('|');

  useEffect(() => {
    const activeCams = cameras.filter((c) => isRealRtspCamera(c));
    if (activeCams.length === 0) return;

    const liveCams = activeCams.filter((c) => c.streamMode !== 'snapshot');
    const snapshotCams = activeCams.filter((c) => c.streamMode === 'snapshot');
    const liveIds = liveCams.map((c) => c.id);

    const controllers: AbortController[] = [];
    const timers: number[] = [];
    const lastCounts: Record<string, number> = {};
    const lastMetaUpdateAt: Record<string, number> = {};
    const pendingBlobs: Record<string, Blob> = {};
    const decoding: Record<string, boolean> = {};
    const pendingUiUrls: Record<string, string> = {};
    let rafId: number | null = null;
    let wsReconnectTimer: number | null = null;
    let wsActive = false;
    let fallbackRunning = false;
    let cancelled = false;
    const textDecoder = new TextDecoder();

    const flushPendingUrls = () => {
      rafId = null;
      if (cancelled) return;
      const entries = Object.entries(pendingUiUrls);
      if (entries.length === 0) return;
      for (const [id] of entries) delete pendingUiUrls[id];
      setLiveBlobUrls((prev) => {
        const next = {...prev};
        for (const [id, url] of entries) {
          const oldUrl = blobUrlsRef.current[id];
          blobUrlsRef.current[id] = url;
          next[id] = url;
          if (oldUrl && oldUrl !== url) {
            window.setTimeout(() => URL.revokeObjectURL(oldUrl), 200);
          }
        }
        return next;
      });
    };

    const scheduleFlush = (camId: string, url: string) => {
      const superseded = pendingUiUrls[camId];
      if (superseded && superseded !== url) {
        URL.revokeObjectURL(superseded);
      }
      pendingUiUrls[camId] = url;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushPendingUrls);
      }
    };

    const pushMeta = (camId: string, frameCount: number, transport: string, active: boolean) => {
      const now = Date.now();
      const prevAt = lastMetaUpdateAt[camId] ?? 0;
      if (active && now - prevAt < 1500 && frameCount > 1) return;
      lastMetaUpdateAt[camId] = now;
      setLiveMeta((prev) => {
        const cur = prev[camId];
        if (cur && cur.active === active && cur.transport === transport && now - prevAt < 1500) {
          return prev;
        }
        return {...prev, [camId]: {frameCount, transport, active}};
      });
    };

    const processNextBlob = (camId: string, frameCount: number, transport?: string) => {
      if (decoding[camId] || cancelled) return;
      const blob = pendingBlobs[camId];
      if (!blob) return;
      delete pendingBlobs[camId];
      decoding[camId] = true;

      const objectUrl = URL.createObjectURL(blob);
      const finish = (ok: boolean) => {
        decoding[camId] = false;
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        if (ok) {
          scheduleFlush(camId, objectUrl);
          pushMeta(camId, frameCount, transport || 'TCP', true);
          setStreamErrors((prev) => (prev[camId] ? {...prev, [camId]: null} : prev));
        } else {
          URL.revokeObjectURL(objectUrl);
        }
        if (pendingBlobs[camId]) {
          processNextBlob(camId, lastCounts[camId] ?? frameCount, transport);
        }
      };

      const img = new Image();
      img.src = objectUrl;
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => finish(false));
      } else {
        img.onload = () => finish(true);
        img.onerror = () => finish(false);
      }
    };

    const startHttpPump = (camList: CameraDevice[], onlyWhenWsDown: boolean) => {
      for (const cam of camList) {
        const isSnapshot = cam.streamMode === 'snapshot';
        const controller = new AbortController();
        controllers.push(controller);

        const pump = async () => {
          if (cancelled || (onlyWhenWsDown && wsActive)) return;
          let nextDelay = isSnapshot ? 2500 : 0;
          try {
            const prevCount = isSnapshot ? undefined : lastCounts[cam.id];
            const url = onGetLiveFrameUrl(cam.id, Date.now(), prevCount);
            const res = await fetch(url, {cache: 'no-store', signal: controller.signal});
            if (cancelled || (onlyWhenWsDown && wsActive)) return;

            if (res.ok) {
              const frameCount = Number(res.headers.get('X-Frame-Count') || '0');
              const transport = (res.headers.get('X-Stream-Transport') || 'tcp').toUpperCase();

              if (!isSnapshot && prevCount && frameCount === prevCount) {
                nextDelay = 40;
              } else {
                const blob = await res.blob();
                if (cancelled || (onlyWhenWsDown && wsActive)) return;
                lastCounts[cam.id] = frameCount;
                pendingBlobs[cam.id] = blob;
                processNextBlob(cam.id, frameCount, transport);
              }
            } else {
              let errText = `HTTP ${res.status}`;
              try {
                const json = (await res.json()) as {error?: string};
                if (json.error) errText = json.error;
              } catch {
                // ignore non-json
              }
              pushMeta(cam.id, lastCounts[cam.id] ?? 0, 'TCP', false);
              setStreamErrors((prev) =>
                prev[cam.id] === errText ? prev : {...prev, [cam.id]: errText},
              );
              nextDelay = 2000;
            }
          } catch (err) {
            if (cancelled || controller.signal.aborted || (onlyWhenWsDown && wsActive)) return;
            const msg = err instanceof Error ? err.message : 'Falha de conexão com a câmera';
            setStreamErrors((prev) => (prev[cam.id] === msg ? prev : {...prev, [cam.id]: msg}));
            nextDelay = 2000;
          }

          if (!cancelled && !(onlyWhenWsDown && wsActive)) {
            if (nextDelay === 0) {
              void pump();
            } else {
              const t = window.setTimeout(pump, nextDelay);
              timers.push(t);
            }
          }
        };

        void pump();
      }
    };

    const startFallbackIfNeeded = () => {
      if (cancelled || wsActive || fallbackRunning || liveCams.length === 0) return;
      fallbackRunning = true;
      startHttpPump(liveCams, true);
    };

    const resolveWsUrl = () => {
      if (onGetLiveWsUrl) return onGetLiveWsUrl();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${protocol}//${window.location.host}/ws/live`;
    };

    const connectLiveWs = () => {
      if (cancelled || liveIds.length === 0) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(resolveWsUrl());
      } catch {
        startFallbackIfNeeded();
        wsReconnectTimer = window.setTimeout(connectLiveWs, 3000);
        return;
      }
      ws.binaryType = 'arraybuffer';
      liveWsRef.current = ws;

      const openTimeout = window.setTimeout(() => {
        if (!wsActive && !cancelled) startFallbackIfNeeded();
      }, 2000);
      timers.push(openTimeout);

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        window.clearTimeout(openTimeout);
        wsActive = true;
        fallbackRunning = false;
        ws.send(JSON.stringify({type: 'subscribe', cameraIds: liveIds}));
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data) as {
              type?: string;
              cameraId?: string;
              transport?: string;
              active?: boolean;
              error?: string | null;
            };
            if (msg.type === 'meta' && msg.cameraId) {
              pushMeta(
                msg.cameraId,
                lastCounts[msg.cameraId] ?? 0,
                (msg.transport || 'tcp').toUpperCase(),
                Boolean(msg.active),
              );
              if (msg.error) {
                const errStr = msg.error;
                const targetId = msg.cameraId;
                setStreamErrors((prev) =>
                  prev[targetId] === errStr ? prev : {...prev, [targetId]: errStr},
                );
              }
            }
          } catch {
            // ignore malformed meta
          }
          return;
        }

        const buf = event.data as ArrayBuffer;
        if (!(buf instanceof ArrayBuffer) || buf.byteLength < 6) return;
        const view = new DataView(buf);
        const idLen = view.getUint8(0);
        if (buf.byteLength < 1 + idLen + 4 + 2) return;
        const camId = textDecoder.decode(new Uint8Array(buf, 1, idLen));
        const frameCount = view.getUint32(1 + idLen, false);
        const jpegSlice = new Uint8Array(buf, 1 + idLen + 4);
        lastCounts[camId] = frameCount;
        pendingBlobs[camId] = new Blob([jpegSlice], {type: 'image/jpeg'});
        processNextBlob(camId, frameCount);
      };

      const onDrop = () => {
        window.clearTimeout(openTimeout);
        if (liveWsRef.current === ws) liveWsRef.current = null;
        wsActive = false;
        if (!cancelled) {
          startFallbackIfNeeded();
          wsReconnectTimer = window.setTimeout(connectLiveWs, 2500);
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
      ws.onclose = onDrop;
    };

    if (liveCams.length > 0) {
      connectLiveWs();
    }
    if (snapshotCams.length > 0) {
      startHttpPump(snapshotCams, false);
    }

    return () => {
      cancelled = true;
      wsActive = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (wsReconnectTimer !== null) window.clearTimeout(wsReconnectTimer);
      for (const c of controllers) c.abort();
      for (const t of timers) window.clearTimeout(t);
      for (const url of Object.values(pendingUiUrls)) URL.revokeObjectURL(url);
      if (liveWsRef.current) {
        try {
          liveWsRef.current.close();
        } catch {
          // ignore
        }
        liveWsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camerasSignature, onGetLiveFrameUrl, onGetLiveWsUrl]);

  // Função Tour (alternância automática entre páginas de câmeras ou planos salvos)
  useEffect(() => {
    if (!tourActive) {
      setTourProgress(0);
      return;
    }
    const tickMs = 200;
    const totalMs = Math.max(3, tourIntervalSec) * 1000;
    let elapsed = 0;

    const timer = window.setInterval(() => {
      elapsed += tickMs;
      setTourProgress(Math.min(100, (elapsed / totalMs) * 100));
      if (elapsed >= totalMs) {
        elapsed = 0;
        if (tourMode === 'plans' && mosaicPlans.length > 0) {
          const currIdx = mosaicPlans.findIndex((p) => p.id === activePlanId);
          const nextPlan = mosaicPlans[(currIdx + 1) % mosaicPlans.length];
          if (nextPlan) {
            setActivePlanId(nextPlan.id);
            setLayout(nextPlan.layout);
            setMosaicSlots(nextPlan.slots);
          }
        } else if (cameras.length > 0) {
          const totalPages = Math.max(1, Math.ceil(cameras.length / slotCount));
          setTourPage((prev) => {
            const nextPage = (prev + 1) % totalPages;
            const start = nextPage * slotCount;
            setMosaicSlots(
              Array.from({length: slotCount}, (_, idx) => cameras[start + idx]?.id ?? null),
            );
            return nextPage;
          });
        }
      }
    }, tickMs);

    return () => window.clearInterval(timer);
  }, [tourActive, tourIntervalSec, tourMode, mosaicPlans, activePlanId, cameras, slotCount]);

  const camerasByRoom = useMemo(() => {
    const map = new Map<string, CameraDevice[]>();
    for (const cam of cameras) {
      const key = cam.room || 'Sem ambiente';
      const list = map.get(key) ?? [];
      list.push(cam);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [cameras]);

  const cameraEvents = useMemo(
    () => eventLogs.filter((e) => e.module === 'Câmeras' || e.module === 'Armazenamento'),
    [eventLogs],
  );

  const anyRecording = cameras.some((c) => c.recording);

  const getFeedSrc = (
    cam: CameraDevice,
  ): {src: string; isLiveStream: boolean; isAutoSnapshot: boolean} => {
    const real = isRealRtspCamera(cam);
    const liveUrl = liveBlobUrls[cam.id];
    if (real && cam.streamMode !== 'snapshot') {
      return {src: liveUrl || cam.imageUrl, isLiveStream: true, isAutoSnapshot: false};
    }
    if (real && cam.streamMode === 'snapshot') {
      return {src: liveUrl || cam.imageUrl, isLiveStream: false, isAutoSnapshot: true};
    }
    return {src: cam.imageUrl, isLiveStream: false, isAutoSnapshot: false};
  };

  const handleManualRefresh = (cam: CameraDevice) => {
    setStreamErrors((prev) => ({...prev, [cam.id]: null}));
    setLiveRetryKeys((prev) => ({...prev, [cam.id]: (prev[cam.id] ?? 0) + 1}));
    if (liveWsRef.current?.readyState === WebSocket.OPEN) {
      liveWsRef.current.send(JSON.stringify({type: 'restart', cameraId: cam.id}));
    }
    onCaptureSnapshot(cam.id);
  };

  const handleDownloadSnapshot = (cam: CameraDevice) => {
    const liveBlob = liveBlobUrls[cam.id];
    const link = document.createElement('a');
    link.href = liveBlob || cam.imageUrl;
    link.download = `${cam.id}_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
    link.click();
    if (!liveBlob) onCaptureSnapshot(cam.id);
  };

  const handleToggleWallFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (wallRef.current) {
        await wallRef.current.requestFullscreen();
      }
    } catch {
      // browser denied fullscreen
    }
  };

  const handleSelectPlan = (plan: MosaicPlan) => {
    setActivePlanId(plan.id);
    setLayout(plan.layout);
    setMosaicSlots(plan.slots);
    setSelectedSlotIdx(0);
    setTourPage(0);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planNameDraft.trim()) return;
    await onCreateMosaic({
      name: planNameDraft.trim(),
      layout,
      slots: mosaicSlots.slice(0, slotCount),
      tourEnabled: true,
    });
    setPlanNameDraft('');
    setShowSavePlanModal(false);
  };

  const handleAssignCameraToSlot = (cameraId: string) => {
    setMosaicSlots((prev) => {
      const next = Array.from({length: slotCount}, (_, idx) => prev[idx] ?? null);
      const safeIdx = Math.min(selectedSlotIdx, slotCount - 1);
      next[safeIdx] = cameraId;
      return next;
    });
    setSelectedSlotIdx((prev) => (prev + 1) % slotCount);
  };

  const handleClearSlot = (idx: number) => {
    setMosaicSlots((prev) => {
      const next = [...prev];
      next[idx] = null;
      return next;
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newRtspUrl.trim()) return;
    await onAddCamera({
      name: newName.trim(),
      room: newRoom.trim() || 'Área Externa',
      rtspUrl: newRtspUrl.trim(),
      streamMode: newStreamMode,
      resolution: newResolution,
      motionDetection: newMotion,
      recording: newRecording,
      quotaGb: Math.max(1, Number(newQuotaGb) || 20),
      retentionDays: Math.max(1, Number(newRetentionDays) || 7),
      loopRecording: newLoopRecording,
    });
    setNewName('');
    setNewQuotaGb('20');
    setNewRetentionDays('7');
    setNewLoopRecording(true);
    onCloseAddModal();
  };

  const handleOpenScanModal = async () => {
    setShowScanModal(true);
    setScanError(null);
    const detected = await onGetSuggestedSubnet();
    setSubnetInput(detected);
  };

  const handleRunScan = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setScanning(true);
    setScanError(null);
    try {
      const result = await onScanNetwork(subnetInput.trim());
      setScanResult(result);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Falha ao escanear a rede');
    } finally {
      setScanning(false);
    }
  };

  const handleUseDiscoveredCamera = (ip: string, port: number) => {
    const lastOctet = ip.split('.')[3] ?? ip;
    setNewName(`Câmera ${lastOctet}`);
    setNewRtspUrl(`rtsp://admin:SENHA@${ip}:${port}/cam/realmonitor?channel=1&subtype=0`);
    setShowScanModal(false);
    onOpenAddModal();
  };

  const applyPresetToRtsp = (user: string, path: string) => {
    const match = newRtspUrl.match(/@([^:/]+)(?::(\d+))?/);
    const host = match?.[1] ?? '192.168.0.95';
    const port = match?.[2] ?? '554';
    const passMatch = newRtspUrl.match(/^rtsp:\/\/[^:]+:([^@]+)@/);
    const pass = passMatch?.[1] ?? 'SENHA';
    setNewRtspUrl(`rtsp://${user}:${pass}@${host}:${port}${path}`);
  };

  const fullscreenCam = cameras.find((c) => c.id === fullscreenCamId) ?? null;

  const gridClassForLayout = (l: MosaicLayout): string => {
    switch (l) {
      case '1x1':
        return 'grid-cols-1';
      case '2x2':
        return 'grid-cols-1 sm:grid-cols-2';
      case '3x3':
        return 'grid-cols-2 md:grid-cols-3';
      case '4x4':
        return 'grid-cols-2 md:grid-cols-4';
      case '1+5':
        return 'grid-cols-2 md:grid-cols-3';
    }
  };

  const renderMosaicSlot = (idx: number) => {
    const camId = mosaicSlots[idx] ?? null;
    const cam = camId ? cameras.find((c) => c.id === camId) ?? null : null;
    const isSelected = selectedSlotIdx === idx;
    const spanClass = layout === '1+5' && idx === 0 ? 'md:col-span-2 md:row-span-2' : '';

    if (!cam) {
      return (
        <div
          key={`slot-${idx}`}
          onClick={() => setSelectedSlotIdx(idx)}
          className={`flex aspect-video min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-slate-900/90 p-3 text-center transition-colors cursor-pointer ${spanClass} ${
            isSelected ? 'border-sky-500' : 'border-slate-700 hover:border-slate-500'
          }`}
        >
          <Camera className="h-5 w-5 text-slate-600" />
          <span className="text-[11px] text-slate-400">
            Slot {idx + 1} · Clique em uma câmera
          </span>
        </div>
      );
    }

    const feed = getFeedSrc(cam);
    const meta = liveMeta[cam.id];
    const streamActive = feed.isLiveStream && Boolean(meta?.active);
    const profile = getIntelbrasProfile(cam.rtspUrl);
    const errText = streamErrors[cam.id];

    return (
      <div
        key={`slot-${idx}`}
        onClick={() => setSelectedSlotIdx(idx)}
        onDoubleClick={() => setFullscreenCamId(cam.id)}
        className={`group relative aspect-video overflow-hidden rounded-lg border-2 bg-black transition-colors cursor-pointer ${spanClass} ${
          isSelected ? 'border-sky-500' : 'border-slate-800 hover:border-slate-600'
        }`}
      >
        <img
          src={feed.src}
          alt={cam.name}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />

        {/* Topo do slot */}
        <div className="absolute left-2 right-2 top-2 flex items-center justify-between gap-2 text-[11px] text-white">
          <span className="flex items-center gap-1.5 rounded bg-black/55 px-1.5 py-0.5 font-mono font-medium truncate">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                cam.recording
                  ? 'bg-red-500 animate-pulse'
                  : streamActive || cam.online
                    ? 'bg-emerald-400'
                    : 'bg-slate-400'
              }`}
            />
            <span className="truncate">{cam.name}</span>
          </span>
          <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono tabular-nums text-slate-100 shrink-0">
            {feed.isLiveStream
              ? streamActive
                ? `#${meta?.frameCount ?? 0} · ${meta?.transport ?? 'TCP'}`
                : 'Conectando...'
              : clockText}
          </span>
        </div>

        {/* Erro compacto no slot */}
        {errText && cam.streamMode !== 'snapshot' && (
          <div className="pointer-events-none absolute inset-x-2.5 top-9 rounded bg-red-950/85 px-2 py-1 text-[10px] font-mono text-red-200 truncate">
            {errText}
          </div>
        )}

        {/* Barra inferior de ações rápidas */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
          <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] text-slate-100">
            {cam.recording ? 'REC · ' : ''}
            {cam.room}
          </span>
          <div className="flex items-center gap-1 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            {profile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void onSwitchQuality(cam.id, profile === 'main' ? 'sub' : 'main');
                }}
                title={profile === 'main' ? 'Trocar para sub-fluxo leve (SD)' : 'Trocar para fluxo principal (HD)'}
                className="rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white hover:bg-sky-600"
              >
                {profile === 'main' ? 'HD' : 'SD'}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateConfig(cam.id, {recording: !cam.recording});
              }}
              aria-label={cam.recording ? `Parar gravação de ${cam.name}` : `Gravar ${cam.name}`}
              className={`rounded p-1 text-white ${
                cam.recording ? 'bg-red-600 hover:bg-red-700' : 'bg-black/70 hover:bg-red-600'
              }`}
            >
              <Video className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDownloadSnapshot(cam);
              }}
              aria-label={`Snapshot de ${cam.name}`}
              className="rounded bg-black/70 p-1 text-white hover:bg-slate-700"
            >
              <Download className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFullscreenCamId(cam.id);
              }}
              aria-label={`Ampliar e abrir PTZ de ${cam.name}`}
              className="rounded bg-black/70 p-1 text-white hover:bg-sky-600"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClearSlot(idx);
              }}
              aria-label={`Limpar slot ${idx + 1}`}
              className="rounded bg-black/70 p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho SIM Next */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Central de Monitoramento
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Mosaicos ao vivo, planos favoritos, Tour automático, E-Map interativo e controle PTZ
            Intelbras.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {cameras.filter((c) => c.online).length}/{cameras.length} online · {clockText}
          </span>
          <button
            type="button"
            disabled={Boolean(busyIds['batch-record']) || cameras.length === 0}
            onClick={() => void onBatchRecord(!anyRecording)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              anyRecording
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            {anyRecording ? <Square className="h-3.5 w-3.5 fill-current" /> : <Video className="h-3.5 w-3.5" />}
            {anyRecording ? 'Parar Todas' : 'Gravar Todas'}
          </button>
          <button
            type="button"
            onClick={handleOpenScanModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Search className="h-3.5 w-3.5" />
            Buscar na Rede
          </button>
        </div>
      </div>

      {/* Abas estilo SIM Next */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        {(
          [
            {id: 'mosaic', label: 'Mosaico Ao Vivo', icon: LayoutGrid},
            {id: 'cards', label: 'Gerenciar Câmeras', icon: Grid2x2},
            ...(recordingsContent ? ([{id: 'recordings', label: 'Gravações', icon: Film}] as const) : []),
            {id: 'emap', label: 'E-Map (Planta)', icon: MapIcon},
            {id: 'events', label: `Movimento & Eventos (${motionEvents.length})`, icon: Bell},
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ABA 1: MOSAICO AO VIVO + PLANOS + TOUR + ÁRVORE DE DISPOSITIVOS */}
      {activeTab === 'mosaic' && (
        <div
          ref={wallRef}
          className={`space-y-3 ${isWallFullscreen ? 'bg-slate-950 p-4 min-h-screen flex flex-col' : ''}`}
        >
          {/* Barra de ferramentas do Mosaico */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            {/* Grade */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLayout(opt.id);
                      setActivePlanId('');
                      setSelectedSlotIdx(0);
                      setTourPage(0);
                      setMosaicSlots((prev) =>
                        Array.from({length: opt.count}, (_, idx) => prev[idx] ?? cameras[idx]?.id ?? null),
                      );
                    }}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                      layout === opt.id
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Planos / Favoritos */}
              <div className="flex flex-wrap items-center gap-1 pl-1">
                {mosaicPlans.map((plan) => (
                  <div key={plan.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => handleSelectPlan(plan)}
                      className={`rounded-l-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        activePlanId === plan.id
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {plan.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteMosaic(plan.id)}
                      aria-label={`Remover plano ${plan.name}`}
                      className="rounded-r-md border border-l-0 border-slate-200 px-1.5 py-1 text-slate-400 hover:text-red-600 dark:border-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {activePlanId && (
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateMosaic(activePlanId, {
                        layout,
                        slots: mosaicSlots.slice(0, slotCount),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    title="Sobrescrever plano ativo com o mosaico atual"
                  >
                    <Save className="h-3 w-3" />
                    Atualizar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSavePlanModal(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 px-2 py-1 text-xs text-slate-600 hover:border-slate-400 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  <Plus className="h-3 w-3" />
                  Salvar Plano
                </button>
              </div>
            </div>

            {/* Tour + Fullscreen */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={tourMode}
                onChange={(e) => setTourMode(e.target.value as 'pages' | 'plans')}
                aria-label="Modo do Tour"
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="pages">Tour: Páginas</option>
                <option value="plans">Tour: Planos</option>
              </select>
              <select
                value={tourIntervalSec}
                onChange={(e) => setTourIntervalSec(Number(e.target.value))}
                aria-label="Intervalo do Tour"
                className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value={5}>5s</option>
                <option value={10}>10s</option>
                <option value={15}>15s</option>
                <option value={30}>30s</option>
                <option value={60}>60s</option>
              </select>
              <button
                type="button"
                onClick={() => setTourActive((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  tourActive
                    ? 'bg-amber-600 text-white hover:bg-amber-700'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {tourActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {tourActive ? 'Pausar Tour' : 'Tour'}
              </button>
              <button
                type="button"
                onClick={() => setShowDeviceTree((prev) => !prev)}
                title="Mostrar/ocultar lista de câmeras"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {showDeviceTree ? (
                  <ChevronLeft className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleWallFullscreen()}
                aria-label="Alternar tela cheia do mosaico"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                {isWallFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
                {isWallFullscreen ? 'Sair' : 'Tela Cheia'}
              </button>
            </div>
          </div>

          {/* Barra de progresso do Tour */}
          {tourActive && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full bg-amber-500 transition-[width] duration-200 ease-linear"
                style={{width: `${tourProgress}%`}}
              />
            </div>
          )}

          {/* Área Árvore de Dispositivos + Grade de Vídeo */}
          <div className={`grid gap-3 ${showDeviceTree && !isWallFullscreen ? 'lg:grid-cols-12' : 'grid-cols-1'} flex-1`}>
            {showDeviceTree && !isWallFullscreen && (
              <aside className="rounded-xl border border-slate-200 bg-white p-3 space-y-3 lg:col-span-3 xl:col-span-2 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Dispositivos
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    Slot {selectedSlotIdx + 1}
                  </span>
                </div>

                {cameras.length === 0 ? (
                  <button
                    type="button"
                    onClick={onOpenAddModal}
                    className="w-full rounded-lg border border-dashed border-slate-300 py-4 text-xs text-slate-500 hover:text-slate-900 dark:border-slate-700"
                  >
                    + Adicionar Câmera
                  </button>
                ) : (
                  <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                    {camerasByRoom.map(([room, roomCams]) => (
                      <div key={room} className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          {room}
                        </p>
                        {roomCams.map((cam) => {
                          const inGrid = mosaicSlots.includes(cam.id);
                          return (
                            <button
                              key={cam.id}
                              type="button"
                              onClick={() => handleAssignCameraToSlot(cam.id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                                inGrid
                                  ? 'bg-slate-100 text-slate-900 font-medium dark:bg-slate-800 dark:text-slate-100'
                                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/60'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`h-2 w-2 rounded-full shrink-0 ${
                                    cam.recording
                                      ? 'bg-red-500'
                                      : cam.online
                                        ? 'bg-emerald-500'
                                        : 'bg-slate-400'
                                  }`}
                                />
                                <span className="truncate">{cam.name}</span>
                              </span>
                              {cam.recording && (
                                <span className="font-mono text-[9px] text-red-600 dark:text-red-400">
                                  REC
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
                {tourActive && (
                  <p className="border-t border-slate-100 pt-2 text-[11px] text-amber-700 dark:border-slate-800 dark:text-amber-400">
                    Tour ativo ({tourMode === 'pages' ? `página ${tourPage + 1}` : 'planos'}) · {tourIntervalSec}s
                  </p>
                )}
              </aside>
            )}

            <div className={showDeviceTree && !isWallFullscreen ? 'lg:col-span-9 xl:col-span-10' : 'w-full'}>
              <div className={`grid gap-2.5 ${gridClassForLayout(layout)}`}>
                {Array.from({length: slotCount}, (_, idx) => renderMosaicSlot(idx))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                Dica: clique em um slot e depois em uma câmera na lista à esquerda para trocar. Dê
                duplo clique em qualquer câmera para ampliar com controle <strong>PTZ</strong> e{' '}
                <strong>Zoom Digital</strong>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ABA 2: GERENCIAR CÂMERAS (Cards completos) */}
      {activeTab === 'cards' && (
        <>
          {cameras.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Nenhuma câmera RTSP cadastrada.
              </p>
              <button
                type="button"
                onClick={onOpenAddModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar Câmera
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
              {cameras.map((cam) => {
                const isBusy = Boolean(busyIds[cam.id]);
                const feed = getFeedSrc(cam);
                const isBroken = Boolean(brokenImages[feed.src]);
                const isEditingRtsp = editingRtspId === cam.id;
                const meta = liveMeta[cam.id];
                const streamActive = feed.isLiveStream && Boolean(meta?.active);
                const profile = getIntelbrasProfile(cam.rtspUrl);

                return (
                  <article
                    key={cam.id}
                    className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
                      {!isBroken ? (
                        <img
                          src={feed.src}
                          alt={`Transmissão da câmera ${cam.name}`}
                          referrerPolicy="no-referrer"
                          onLoad={() => {
                            setBrokenImages((prev) => {
                              if (!prev[feed.src]) return prev;
                              const next = {...prev};
                              delete next[feed.src];
                              return next;
                            });
                          }}
                          onError={() => {
                            if (!feed.src.startsWith('blob:')) {
                              setBrokenImages((prev) => ({...prev, [feed.src]: true}));
                            }
                          }}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-900 text-slate-300">
                          <Camera className="h-8 w-8 text-slate-500" />
                          <span className="text-xs font-medium">{cam.name}</span>
                        </div>
                      )}

                      <div className="absolute left-2.5 top-2.5 right-2.5 flex items-center justify-between gap-2 text-xs text-white">
                        <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono font-medium tabular-nums">
                          {cam.name} ·{' '}
                          {feed.isLiveStream
                            ? streamActive
                              ? `AO VIVO · #${meta?.frameCount ?? 0} · ${meta?.transport ?? 'TCP'}`
                              : 'Conectando...'
                            : feed.isAutoSnapshot
                              ? meta?.active
                                ? `Auto 2,5s · #${meta.frameCount}`
                                : 'Conectando...'
                              : STREAM_LABELS[cam.streamMode]}
                        </span>
                        <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono tabular-nums">{clockText}</span>
                      </div>

                      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 text-xs text-slate-100">
                        <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono tabular-nums">
                          {cam.resolution} · {cam.fps} fps
                          {cam.recording ? ' · REC' : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {profile && (
                            <button
                              type="button"
                              onClick={() =>
                                void onSwitchQuality(cam.id, profile === 'main' ? 'sub' : 'main')
                              }
                              className="rounded-md bg-black/60 px-2 py-1 font-mono text-[10px] font-semibold text-white hover:bg-sky-600"
                            >
                              {profile === 'main' ? 'HD → SD' : 'SD → HD'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setFullscreenCamId(cam.id)}
                            aria-label={`Ampliar câmera ${cam.name}`}
                            className="rounded-md bg-black/50 p-1.5 text-white hover:bg-black/80"
                          >
                            <Maximize2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                      <div>
                        {editingMetaId === cam.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const nextName = editNameDraft.trim();
                              const nextRoom = editRoomDraft.trim();
                              if (!nextName) return;
                              onUpdateConfig(cam.id, {
                                name: nextName,
                                ...(nextRoom ? {room: nextRoom} : {}),
                              });
                              setEditingMetaId(null);
                            }}
                            className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-950"
                          >
                            <div>
                              <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                                Nome da câmera
                              </label>
                              <input
                                type="text"
                                required
                                autoFocus
                                maxLength={80}
                                value={editNameDraft}
                                onChange={(e) => setEditNameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setEditingMetaId(null);
                                }}
                                placeholder="Ex.: Portão Social"
                                className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                                Ambiente / Local
                              </label>
                              <input
                                type="text"
                                maxLength={60}
                                value={editRoomDraft}
                                onChange={(e) => setEditRoomDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setEditingMetaId(null);
                                }}
                                placeholder="Ex.: Área Externa"
                                className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingMetaId(null)}
                                className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-white dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                Cancelar
                              </button>
                              <button
                                type="submit"
                                disabled={!editNameDraft.trim()}
                                className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                              >
                                Salvar
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <h2 className="truncate font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                                {cam.name}
                              </h2>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMetaId(cam.id);
                                  setEditNameDraft(cam.name);
                                  setEditRoomDraft(cam.room);
                                }}
                                title={`Editar nome e ambiente de ${cam.name}`}
                                aria-label={`Editar nome e ambiente de ${cam.name}`}
                                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                              {cam.room}
                            </span>
                          </div>
                        )}
                        <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                          Cota {cam.quotaGb ?? 20} GB · {cam.retentionDays ?? 7}d · Loop{' '}
                          {cam.loopRecording !== false ? 'ativo' : 'pausado'}
                        </p>

                        <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                          {(['snapshot', 'hls', 'webrtc'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              disabled={isBusy}
                              onClick={() => onUpdateConfig(cam.id, {streamMode: mode})}
                              className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                cam.streamMode === mode
                                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                              }`}
                            >
                              {STREAM_LABELS[mode]}
                            </button>
                          ))}
                        </div>

                        <div className="mt-3">
                          {isEditingRtsp ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={rtspDraft}
                                  onChange={(e) => setRtspDraft(e.target.value)}
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUpdateConfig(cam.id, {rtspUrl: rtspDraft});
                                    setStreamErrors((prev) => ({...prev, [cam.id]: null}));
                                    setLiveRetryKeys((prev) => ({
                                      ...prev,
                                      [cam.id]: (prev[cam.id] ?? 0) + 1,
                                    }));
                                    setEditingRtspId(null);
                                  }}
                                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
                                >
                                  Salvar
                                </button>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Mantenha <span className="font-mono">****</span> para preservar a
                                senha atual ou digite a nova senha.
                              </p>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs text-slate-500 truncate dark:text-slate-400">
                                {maskRtspUrlDisplay(cam.rtspUrl)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRtspId(cam.id);
                                  setRtspDraft(maskRtspUrlDisplay(cam.rtspUrl));
                                }}
                                className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-400 dark:hover:text-slate-100"
                              >
                                Editar RTSP
                              </button>
                            </div>
                          )}
                        </div>
                        {streamErrors[cam.id] && cam.streamMode !== 'snapshot' && (
                          <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 font-mono text-xs text-red-700 break-words dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                            Erro RTSP: {streamErrors[cam.id]}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              onUpdateConfig(cam.id, {motionDetection: !cam.motionDetection})
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                              cam.motionDetection
                                ? 'bg-amber-600 text-white hover:bg-amber-700'
                                : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                            }`}
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Movimento
                          </button>
                          {cam.motionDetection && (
                            <select
                              aria-label={`Sensibilidade de movimento de ${cam.name}`}
                              value={cam.motionSensitivity ?? 'medium'}
                              onChange={(e) =>
                                onUpdateConfig(cam.id, {
                                  motionSensitivity: e.target.value as MotionSensitivity,
                                })
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <option value="low">Baixa</option>
                              <option value="medium">Média</option>
                              <option value="high">Alta</option>
                            </select>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onUpdateConfig(cam.id, {recording: !cam.recording})}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                              cam.recording
                                ? 'bg-red-600 text-white hover:bg-red-700'
                                : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Video className="h-3.5 w-3.5" />
                            {cam.recording ? 'Gravando' : 'Gravar'}
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {onViewRecordings && (
                            <button
                              type="button"
                              onClick={() => onViewRecordings(cam.id)}
                              aria-label={`Ver gravações de ${cam.name}`}
                              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <Film className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleManualRefresh(cam)}
                            aria-label={`Atualizar transmissão de ${cam.name}`}
                            className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadSnapshot(cam)}
                            aria-label={`Baixar snapshot de ${cam.name}`}
                            className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteCamera(cam.id)}
                            aria-label={`Remover câmera ${cam.name}`}
                            className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ABA 3: GRAVAÇÕES & PLAYBACK */}
      {activeTab === 'recordings' && recordingsContent}

      {/* ABA 4: E-MAP (Planta Baixa Interativa) */}
      {activeTab === 'emap' && (
        <EmapPanel
          emaps={emaps}
          cameras={cameras}
          liveBlobUrls={liveBlobUrls}
          onCreateEmap={onCreateEmap}
          onUpdateEmap={onUpdateEmap}
          onDeleteEmap={onDeleteEmap}
          onUploadImage={onUploadEmapImage}
          onDeleteImage={onDeleteEmapImage}
          onOpenFullscreen={(camId) => setFullscreenCamId(camId)}
          onViewRecordings={onViewRecordings}
        />
      )}

      {/* ABA 5: DETECÇÕES DE MOVIMENTO & CENTRAL DE EVENTOS */}
      {activeTab === 'events' && (
        <div className="space-y-6">
          {/* Painel de Controle e Histórico de Movimento */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Detecções de Movimento
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Detecção contínua com classificação automática local por categoria (pessoas,
                    carros, bicicletas, motos e animais).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onClassifyPendingMotion && (() => {
                  const pendingCnt = motionEvents.filter(
                    (e) => Boolean(e.snapshotUrl) && !isMotionCategory(e.category),
                  ).length;
                  const isRunning = Boolean(classifyStatus?.running);
                  if (!isRunning && pendingCnt === 0) return null;
                  return (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => {
                        void onClassifyPendingMotion(false).then(() => {
                          onFetchMotionClassifyStatus?.().then(setClassifyStatus).catch(() => {});
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-70 whitespace-nowrap dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200 dark:hover:bg-indigo-950/80"
                    >
                      {isRunning ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Classificando {classifyStatus?.processed ?? 0}/{classifyStatus?.total ?? pendingCnt}
                        </>
                      ) : (
                        <>
                          <ScanSearch className="h-3.5 w-3.5" />
                          Classificar fotos ({pendingCnt})
                        </>
                      )}
                    </button>
                  );
                })()}
                <select
                  aria-label="Filtrar detecções por câmera"
                  value={motionCamFilter}
                  onChange={(e) => setMotionCamFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="all">Todas as câmeras ({motionEvents.length})</option>
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({motionEvents.filter((e) => e.cameraId === c.id).length})
                    </option>
                  ))}
                </select>
                {onClearMotionEvents && motionEvents.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onClearMotionEvents(motionCamFilter === 'all' ? undefined : motionCamFilter)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-red-600 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Limpar histórico
                  </button>
                )}
              </div>
            </div>

            {classifyStatus?.modelError && (
              <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                Classificação automática indisponível no momento: {classifyStatus.modelError} (você
                pode clicar em <strong>Classificar fotos</strong> para tentar novamente ou escolher a
                categoria ao abrir cada imagem.)
              </div>
            )}

            {/* Controle rápido por câmera */}
            {cameras.length > 0 && (
              <div className="flex flex-wrap gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/40">
                {cameras.map((cam) => (
                  <div
                    key={cam.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        cam.motionDetection
                          ? cam.motionDetectorActive
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                          : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                      title={
                        cam.motionDetection
                          ? cam.motionDetectorActive
                            ? 'Detector ativo'
                            : 'Detector iniciando...'
                          : 'Desativado'
                      }
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {cam.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig(cam.id, {motionDetection: !cam.motionDetection})
                      }
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        cam.motionDetection
                          ? 'bg-amber-600 text-white hover:bg-amber-700'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {cam.motionDetection ? 'Ativa' : 'Ativar'}
                    </button>
                    {cam.motionDetection && (
                      <select
                        aria-label={`Sensibilidade de ${cam.name}`}
                        value={cam.motionSensitivity ?? 'medium'}
                        onChange={(e) =>
                          onUpdateConfig(cam.id, {
                            motionSensitivity: e.target.value as MotionSensitivity,
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                      >
                        <option value="low">Baixa</option>
                        <option value="medium">Média</option>
                        <option value="high">Alta</option>
                      </select>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Filtros por categoria + Lista de detecções */}
            {(() => {
              const byCam =
                motionCamFilter === 'all'
                  ? motionEvents
                  : motionEvents.filter((e) => e.cameraId === motionCamFilter);

              const categoryCounts: Record<MotionCategory, number> = {
                person: 0,
                car: 0,
                bicycle: 0,
                motorcycle: 0,
                animal: 0,
                other: 0,
              };
              let unclassifiedCount = 0;

              for (const ev of byCam) {
                const cats =
                  ev.categories && ev.categories.length > 0
                    ? ev.categories.filter(isMotionCategory)
                    : isMotionCategory(ev.category)
                      ? [ev.category]
                      : [];
                if (cats.length === 0) {
                  unclassifiedCount += 1;
                } else {
                  for (const c of new Set(cats)) {
                    categoryCounts[c] += 1;
                  }
                }
              }

              const filtered = byCam.filter((ev) => {
                if (motionCategoryFilter === 'all') return true;
                if (motionCategoryFilter === 'unclassified') {
                  return !isMotionCategory(ev.category) && !(ev.categories && ev.categories.length > 0);
                }
                return (
                  ev.category === motionCategoryFilter ||
                  Boolean(ev.categories?.includes(motionCategoryFilter))
                );
              });

              return (
                <>
                  {/* Barra de categorias */}
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setMotionCategoryFilter('all')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        motionCategoryFilter === 'all'
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      Todos
                      <span className="font-mono text-[10px] tabular-nums opacity-80">
                        {byCam.length}
                      </span>
                    </button>

                    {MOTION_CATEGORY_ORDER.map((cat) => {
                      const meta = MOTION_CATEGORY_META[cat];
                      const Icon = MOTION_CATEGORY_ICONS[cat];
                      const active = motionCategoryFilter === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setMotionCategoryFilter(active ? 'all' : cat)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            active ? meta.chipActiveCls : meta.chipIdleCls
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {meta.pluralLabel}
                          <span className="font-mono text-[10px] tabular-nums opacity-80">
                            {categoryCounts[cat]}
                          </span>
                        </button>
                      );
                    })}

                    {unclassifiedCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setMotionCategoryFilter(
                            motionCategoryFilter === 'unclassified' ? 'all' : 'unclassified',
                          )
                        }
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                          motionCategoryFilter === 'unclassified'
                            ? 'border-amber-600 bg-amber-600 text-white'
                            : 'border-dashed border-slate-300 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                        }`}
                      >
                        Pendentes
                        <span className="font-mono text-[10px] tabular-nums opacity-80">
                          {unclassifiedCount}
                        </span>
                      </button>
                    )}
                  </div>

                  {filtered.length === 0 ? (
                    <p className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      {motionCategoryFilter === 'all'
                        ? 'Nenhuma detecção de movimento registrada ainda para este filtro. Quando houver movimento nas câmeras com detecção ativa, a foto e o horário aparecerão aqui.'
                        : `Nenhuma detecção encontrada na categoria "${
                            motionCategoryFilter === 'unclassified'
                              ? 'Pendentes'
                              : MOTION_CATEGORY_META[motionCategoryFilter].pluralLabel
                          }".`}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
                      {filtered.map((ev) => {
                        const snapSrc = ev.snapshotUrl
                          ? onGetMotionSnapshotUrl
                            ? onGetMotionSnapshotUrl(ev.snapshotUrl)
                            : ev.snapshotUrl
                          : null;
                        const sensText =
                          ev.sensitivity === 'high'
                            ? 'Alta'
                            : ev.sensitivity === 'low'
                              ? 'Baixa'
                              : 'Média';
                        const evCats =
                          ev.categories && ev.categories.length > 0
                            ? ev.categories.filter(isMotionCategory)
                            : isMotionCategory(ev.category)
                              ? [ev.category]
                              : [];
                        const primaryCat = evCats[0];
                        const extraCats = evCats.slice(1, 3);
                        const primaryScore = primaryCat
                          ? ev.detections?.find((d) => d.category === primaryCat)?.score
                          : undefined;

                        return (
                          <div
                            key={ev.id}
                            className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/50"
                          >
                            <button
                              type="button"
                              disabled={!snapSrc}
                              onClick={() => snapSrc && setPreviewMotionEvent(ev)}
                              className="relative aspect-video w-full overflow-hidden bg-slate-100 text-left dark:bg-slate-800"
                            >
                              {snapSrc ? (
                                <img
                                  src={snapSrc}
                                  alt={`Movimento em ${ev.cameraName}`}
                                  className="h-full w-full object-cover transition-transform hover:scale-[1.02]"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                                  Sem foto capturada
                                </div>
                              )}

                              {/* Selos de categoria no canto superior esquerdo */}
                              <div className="absolute left-2 top-2 flex flex-wrap items-center gap-1 max-w-[75%]">
                                {primaryCat ? (
                                  <>
                                    {(() => {
                                      const meta = MOTION_CATEGORY_META[primaryCat];
                                      const Icon = MOTION_CATEGORY_ICONS[primaryCat];
                                      return (
                                        <span
                                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold shadow-sm ${meta.badgeCls}`}
                                        >
                                          <Icon className="h-3 w-3" />
                                          {meta.label}
                                          {primaryScore ? (
                                            <span className="font-mono text-[9px] opacity-85 tabular-nums">
                                              {Math.round(primaryScore * 100)}%
                                            </span>
                                          ) : null}
                                        </span>
                                      );
                                    })()}
                                    {extraCats.map((ec) => {
                                      const meta = MOTION_CATEGORY_META[ec];
                                      const Icon = MOTION_CATEGORY_ICONS[ec];
                                      return (
                                        <span
                                          key={`${ev.id}-${ec}`}
                                          title={meta.label}
                                          className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium shadow-sm ${meta.badgeCls}`}
                                        >
                                          <Icon className="h-2.5 w-2.5" />
                                        </span>
                                      );
                                    })}
                                  </>
                                ) : ev.classificationStatus === 'pending' && classifyStatus?.running ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    Analisando...
                                  </span>
                                ) : null}
                              </div>

                              <span className="absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300 tabular-nums">
                                {ev.intensity.toFixed(1)}%
                              </span>
                            </button>
                            <div className="flex items-start justify-between gap-2 p-3">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {ev.cameraName}
                                </p>
                                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {ev.room} · Sens. {sensText}
                                </p>
                                <p className="mt-1 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                                  {new Date(ev.timestamp).toLocaleString('pt-BR')}
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                            {(onOpenMotionInTimeline || onViewRecordings) && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenMotionInTimeline
                                    ? onOpenMotionInTimeline(ev)
                                    : onViewRecordings?.(ev.cameraId)
                                }
                                title="Ir para o vídeo desta detecção na linha do tempo"
                                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70"
                              >
                                <Film className="h-3 w-3" />
                                Vídeo
                              </button>
                            )}
                            {onDeleteMotionEvent && (
                              <button
                                type="button"
                                onClick={() => onDeleteMotionEvent(ev.id)}
                                title="Remover evento"
                                className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                          </div>
                      );
                    })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {/* Log Geral de Eventos */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Log de Eventos (Câmeras &amp; Armazenamento)
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {cameraEvents.length} registros
              </span>
            </div>
            {cameraEvents.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum evento de monitoramento registrado ainda.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto dark:divide-slate-800">
                {cameraEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {ev.protocol}
                        </span>
                        {ev.message}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {ev.payload}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0 dark:text-slate-400">
                      {new Date(ev.timestamp).toLocaleString('pt-BR')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de ampliação do snapshot de movimento */}
      {previewMotionEvent && previewMotionEvent.snapshotUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewMotionEvent(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-xl border border-slate-700 bg-slate-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={
                onGetMotionSnapshotUrl
                  ? onGetMotionSnapshotUrl(previewMotionEvent.snapshotUrl)
                  : previewMotionEvent.snapshotUrl
              }
              alt={`Detecção em ${previewMotionEvent.cameraName}`}
              className="w-full max-h-[75vh] object-contain bg-black"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-4 py-3 text-xs text-slate-200">
              <div>
                <p className="font-semibold">{previewMotionEvent.cameraName}</p>
                <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {previewMotionEvent.room} · Intensidade {previewMotionEvent.intensity.toFixed(1)}%
                  · {new Date(previewMotionEvent.timestamp).toLocaleString('pt-BR')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onUpdateMotionCategory && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                    Categoria:
                    <select
                      value={isMotionCategory(previewMotionEvent.category) ? previewMotionEvent.category : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (isMotionCategory(val)) {
                          void onUpdateMotionCategory(previewMotionEvent.id, val);
                        }
                      }}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    >
                      <option value="" disabled>
                        Selecionar...
                      </option>
                      {MOTION_CATEGORY_ORDER.map((cat) => (
                        <option key={cat} value={cat}>
                          {MOTION_CATEGORY_META[cat].label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {(onOpenMotionInTimeline || onViewRecordings) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = previewMotionEvent;
                      setPreviewMotionEvent(null);
                      if (onOpenMotionInTimeline) {
                        onOpenMotionInTimeline(target);
                      } else {
                        onViewRecordings?.(target.cameraId);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-1.5 font-medium text-slate-900 hover:bg-white"
                  >
                    <Film className="h-3.5 w-3.5" />
                    Ver Vídeo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewMotionEvent(null)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Salvar Plano de Visualização */}
      {showSavePlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Salvar Plano de Visualização
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Salva o layout atual (<span className="font-mono">{layout}</span>) e as câmeras
              posicionadas para acesso rápido ou Tour.
            </p>
            <form onSubmit={handleSavePlan} className="mt-4 space-y-3">
              <input
                type="text"
                required
                autoFocus
                value={planNameDraft}
                onChange={(e) => setPlanNameDraft(e.target.value)}
                placeholder="Ex.: Perímetro Externo"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSavePlanModal(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  Salvar Plano
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Adicionar Câmera */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Adicionar Câmera IP (RTSP)
              </h2>
              <button
                type="button"
                onClick={onCloseAddModal}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fechar modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome da câmera
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex.: Corredor Lateral"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ambiente
                  </label>
                  <input
                    type="text"
                    value={newRoom}
                    onChange={(e) => setNewRoom(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Saída na Web
                  </label>
                  <select
                    value={newStreamMode}
                    onChange={(e) => setNewStreamMode(e.target.value as StreamMode)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="hls">HLS (.m3u8)</option>
                    <option value="webrtc">WebRTC</option>
                    <option value="snapshot">Snapshots</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  URL RTSP da câmera
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {RTSP_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyPresetToRtsp(preset.user, preset.path)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  value={newRtspUrl}
                  onChange={(e) => setNewRtspUrl(e.target.value)}
                  className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Substitua <span className="font-mono">SENHA</span> pela senha RTSP definida no app
                  da câmera.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Resolução
                  </label>
                  <select
                    value={newResolution}
                    onChange={(e) => setNewResolution(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="1920×1080">1080p (Full HD)</option>
                    <option value="2560×1440">1440p (2K)</option>
                    <option value="3840×2160">2160p (4K)</option>
                  </select>
                </div>
                <div className="flex flex-col justify-end gap-1.5 pb-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={newMotion}
                      onChange={(e) => setNewMotion(e.target.checked)}
                    />
                    Detecção de movimento
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={newRecording}
                      onChange={(e) => setNewRecording(e.target.checked)}
                    />
                    Gravar continuamente
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cota (GB)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={newQuotaGb}
                    onChange={(e) => setNewQuotaGb(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Retenção (dias)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={newRetentionDays}
                    onChange={(e) => setNewRetentionDays(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={newLoopRecording}
                      onChange={(e) => setNewLoopRecording(e.target.checked)}
                    />
                    Loop ativo
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCloseAddModal}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  Salvar Câmera
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Buscar na Rede */}
      {showScanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Buscar Câmeras na Rede Local
              </h2>
              <button
                type="button"
                onClick={() => setShowScanModal(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fechar busca"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Varre os IPs da sub-rede local nas portas RTSP{' '}
              <span className="font-mono">554</span> e <span className="font-mono">8554</span>.
            </p>

            <form onSubmit={handleRunScan} className="mt-4 flex items-center gap-2">
              <div className="flex flex-1 items-center rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
                <input
                  type="text"
                  required
                  value={subnetInput}
                  onChange={(e) => setSubnetInput(e.target.value)}
                  placeholder="192.168.0"
                  aria-label="Sub-rede local"
                  className="w-full bg-transparent font-mono text-sm text-slate-900 focus:outline-none dark:text-slate-100"
                />
                <span className="font-mono text-xs text-slate-400 shrink-0">.0/24</span>
              </div>
              <button
                type="submit"
                disabled={scanning}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900"
              >
                {scanning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Buscando...
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Escanear
                  </>
                )}
              </button>
            </form>

            {scanError && (
              <p className="mt-3 text-xs text-red-600 dark:text-red-400">{scanError}</p>
            )}

            <div className="mt-5 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {!scanResult && !scanning && (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Clique em <strong>Escanear</strong> para listar câmeras com porta RTSP aberta.
                </p>
              )}

              {scanning && (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Verificando 254 endereços em <span className="font-mono">{subnetInput}.0/24</span>
                  ...
                </p>
              )}

              {scanResult && !scanning && scanResult.found.length === 0 && (
                <div className="py-6 text-center space-y-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Nenhuma porta RTSP encontrada
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Verifique se a opção RTSP/ONVIF está ativada no app da câmera e se ela está na
                    sub-rede <span className="font-mono">{scanResult.subnet}.0/24</span>.
                  </p>
                </div>
              )}

              {scanResult &&
                !scanning &&
                scanResult.found.map((item) => (
                  <div
                    key={`${item.ip}:${item.port}`}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-medium text-slate-900 tabular-nums dark:text-slate-100">
                        {item.ip}:{item.port}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
                        RTSP aberta · {item.latencyMs} ms
                        {item.alreadyAdded ? ' · Já cadastrada' : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUseDiscoveredCamera(item.ip, item.port)}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900"
                    >
                      Usar câmera
                    </button>
                  </div>
                ))}
            </div>

            {scanResult && !scanning && (
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 font-mono tabular-nums dark:border-slate-800 dark:text-slate-400">
                <span>{scanResult.found.length} encontrada(s)</span>
                <span>{scanResult.durationMs} ms</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Fullscreen + Controle PTZ + Zoom Digital */}
      {fullscreenCam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-3 sm:p-5">
          <div className="flex w-full max-w-6xl max-h-[92vh] flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3 text-white">
              <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <Eye className="h-4 w-4 text-sky-400 shrink-0" />
                <span className="truncate">
                  {fullscreenCam.name} · {STREAM_LABELS[fullscreenCam.streamMode]} ·{' '}
                  {fullscreenCam.room}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadSnapshot(fullscreenCam)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Snapshot
                </button>
                <button
                  type="button"
                  onClick={() => setShowPtzDrawer((prev) => !prev)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                    showPtzDrawer
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-slate-700 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  PTZ
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenCamId(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  aria-label="Fechar visualização"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
              <div
                onPointerDown={(e) => {
                  if (digitalZoom <= 1) return;
                  panDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: panOffset.x,
                    origY: panOffset.y,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!panDragRef.current || digitalZoom <= 1) return;
                  const dx = e.clientX - panDragRef.current.startX;
                  const dy = e.clientY - panDragRef.current.startY;
                  const maxPan = (digitalZoom - 1) * 180;
                  setPanOffset({
                    x: Math.max(-maxPan, Math.min(maxPan, panDragRef.current.origX + dx)),
                    y: Math.max(-maxPan, Math.min(maxPan, panDragRef.current.origY + dy)),
                  });
                }}
                onPointerUp={() => {
                  panDragRef.current = null;
                }}
                className={`relative aspect-video overflow-hidden bg-black lg:aspect-auto ${
                  showPtzDrawer ? 'lg:col-span-9' : 'lg:col-span-12'
                } ${digitalZoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                <img
                  src={getFeedSrc(fullscreenCam).src}
                  alt={fullscreenCam.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  style={{
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${digitalZoom})`,
                  }}
                  className="h-full w-full object-contain transition-transform duration-75"
                />
              </div>

              {showPtzDrawer && (
                <div className="overflow-y-auto border-t border-slate-800 lg:col-span-3 lg:border-l lg:border-t-0">
                  <PtzPanel
                    camera={fullscreenCam}
                    digitalZoom={digitalZoom}
                    onChangeDigitalZoom={(z) => {
                      setDigitalZoom(z);
                      if (z <= 1) setPanOffset({x: 0, y: 0});
                    }}
                    onResetDigitalPan={() => {
                      setDigitalZoom(1);
                      setPanOffset({x: 0, y: 0});
                    }}
                    onSendPtz={onSendPtz}
                    onUpdatePtzPort={(cameraId, port) => onUpdateConfig(cameraId, {ptzPort: port})}
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-950 px-5 py-2 text-xs font-mono text-slate-300">
              <span className="truncate">{maskRtspUrlDisplay(fullscreenCam.rtspUrl)}</span>
              <span className="tabular-nums shrink-0">
                {digitalZoom > 1 ? `ZOOM ${digitalZoom.toFixed(1)}× · ` : ''}
                {clockText}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
