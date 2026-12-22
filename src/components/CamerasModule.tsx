import {
  Camera,
  Download,
  Eye,
  Film,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {CameraDevice, CameraScanResult, StreamMode} from '../types/hub';

interface CamerasModuleProps {
  cameras: CameraDevice[];
  busyIds: Record<string, boolean>;
  showAddModal: boolean;
  onOpenAddModal: () => void;
  onCloseAddModal: () => void;
  onUpdateConfig: (id: string, payload: Record<string, unknown>) => void;
  onCaptureSnapshot: (id: string) => void;
  onGetLiveStreamUrl: (id: string, cacheBust?: number) => string;
  onGetLiveFrameUrl: (id: string, timestamp: number) => string;
  onGetStreamStatus?: (
    id: string,
  ) => Promise<{
    active: boolean;
    frameCount: number;
    hasFrame: boolean;
    lastFrameAt: string | null;
    clients: number;
    transport: 'tcp' | 'udp';
    lastError: string | null;
  } | null>;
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
  onGetSuggestedSubnet: () => Promise<string>;
  onScanNetwork: (subnet?: string) => Promise<CameraScanResult>;
  onViewRecordings?: (cameraId: string) => void;
}

const RTSP_PRESETS: Array<{label: string; user: string; path: string}> = [
  {label: 'Tapo / TP-Link', user: 'usuario', path: '/stream1'},
  {label: 'Intelbras / Dahua', user: 'admin', path: '/cam/realmonitor?channel=1&subtype=0'},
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
  busyIds,
  showAddModal,
  onOpenAddModal,
  onCloseAddModal,
  onUpdateConfig,
  onCaptureSnapshot,
  onGetLiveStreamUrl,
  onGetLiveFrameUrl,
  onGetStreamStatus,
  onAddCamera,
  onDeleteCamera,
  onGetSuggestedSubnet,
  onScanNetwork,
  onViewRecordings,
}: CamerasModuleProps) {
  const [clockText, setClockText] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR'),
  );
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [liveRetryKeys, setLiveRetryKeys] = useState<Record<string, number>>({});
  const [liveBlobUrls, setLiveBlobUrls] = useState<Record<string, string>>({});
  const [liveMeta, setLiveMeta] = useState<
    Record<string, {frameCount: number; transport: string; active: boolean}>
  >({});
  const [streamErrors, setStreamErrors] = useState<Record<string, string | null>>({});
  const blobUrlsRef = useRef<Record<string, string>>({});
  const [fullscreenCamId, setFullscreenCamId] = useState<string | null>(null);
  const [editingRtspId, setEditingRtspId] = useState<string | null>(null);
  const [rtspDraft, setRtspDraft] = useState<string>('');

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

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString('pt-BR'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Limpa Blob URLs ao desmontar
  useEffect(() => {
    return () => {
      for (const url of Object.values(blobUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      blobUrlsRef.current = {};
    };
  }, []);

  // Loop double-buffered ao vivo direto do buffer em RAM (/api/cameras/:id/live.jpg):
  // evita travamento de multipart/x-mixed-replace em Chrome/Safari/antivírus/proxies.
  const camerasSignature = cameras
    .map((c) => `${c.id}:${c.streamMode}:${isRealRtspCamera(c) ? '1' : '0'}:${liveRetryKeys[c.id] ?? 0}`)
    .join('|');

  useEffect(() => {
    const activeCams = cameras.filter((c) => isRealRtspCamera(c));
    if (activeCams.length === 0) return;

    const controllers: AbortController[] = [];
    const timers: number[] = [];
    let cancelled = false;

    for (const cam of activeCams) {
      const intervalMs = cam.streamMode === 'snapshot' ? 2500 : 140;
      const controller = new AbortController();
      controllers.push(controller);

      const pump = async () => {
        if (cancelled) return;
        let nextDelay = intervalMs;
        try {
          const url = onGetLiveFrameUrl(cam.id, Date.now());
          const res = await fetch(url, {cache: 'no-store', signal: controller.signal});
          if (cancelled) return;

          if (res.ok) {
            const frameCount = Number(res.headers.get('X-Frame-Count') || '0');
            const transport = (res.headers.get('X-Stream-Transport') || 'tcp').toUpperCase();
            const blob = await res.blob();
            if (cancelled) return;

            const nextObjectUrl = URL.createObjectURL(blob);
            const prevObjectUrl = blobUrlsRef.current[cam.id];
            blobUrlsRef.current[cam.id] = nextObjectUrl;
            setLiveBlobUrls((prev) => ({...prev, [cam.id]: nextObjectUrl}));
            if (prevObjectUrl) {
              URL.revokeObjectURL(prevObjectUrl);
            }
            setLiveMeta((prev) => ({
              ...prev,
              [cam.id]: {frameCount, transport, active: true},
            }));
            setStreamErrors((prev) => (prev[cam.id] ? {...prev, [cam.id]: null} : prev));
          } else {
            let errText = `HTTP ${res.status}`;
            try {
              const json = (await res.json()) as {error?: string};
              if (json.error) errText = json.error;
            } catch {
              // ignore non-json
            }
            setLiveMeta((prev) => ({
              ...prev,
              [cam.id]: {
                frameCount: prev[cam.id]?.frameCount ?? 0,
                transport: prev[cam.id]?.transport ?? 'TCP',
                active: false,
              },
            }));
            setStreamErrors((prev) => (prev[cam.id] === errText ? prev : {...prev, [cam.id]: errText}));
            nextDelay = 2500;
          }
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          const msg = err instanceof Error ? err.message : 'Falha de conexão com a câmera';
          setStreamErrors((prev) => (prev[cam.id] === msg ? prev : {...prev, [cam.id]: msg}));
          nextDelay = 2500;
        }

        if (!cancelled) {
          const t = window.setTimeout(pump, nextDelay);
          timers.push(t);
        }
      };

      pump();
    }

    return () => {
      cancelled = true;
      for (const c of controllers) c.abort();
      for (const t of timers) window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camerasSignature, onGetLiveFrameUrl]);

  const getFeedSrc = (cam: CameraDevice): {src: string; isLiveStream: boolean; isAutoSnapshot: boolean} => {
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
    onCaptureSnapshot(cam.id);
  };

  const fullscreenCam = cameras.find((c) => c.id === fullscreenCamId) ?? null;

  const handleDownloadSnapshot = (cam: CameraDevice) => {
    onCaptureSnapshot(cam.id);
    const link = document.createElement('a');
    link.href = cam.imageUrl;
    link.download = `${cam.id}_snapshot.jpg`;
    link.click();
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
    setNewRtspUrl(`rtsp://admin:SENHA@${ip}:${port}/stream1`);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Módulo Câmeras
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Ingestão RTSP convertida em fluxos HLS, WebRTC de baixa latência e snapshots em tempo
            real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            {cameras.filter((c) => c.online).length} fluxos ativos · {clockText}
          </span>
          <button
            type="button"
            onClick={handleOpenScanModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Search className="h-3.5 w-3.5" />
            Buscar na Rede
          </button>
        </div>
      </div>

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

                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/45" />

                  <div className="absolute left-3 top-3 right-3 flex items-center justify-between gap-2 text-xs text-white">
                    <span className="font-mono font-medium drop-shadow tabular-nums">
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
                    <span className="font-mono tabular-nums drop-shadow">{clockText}</span>
                  </div>

                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 text-xs text-slate-200">
                    <span className="font-mono tabular-nums">
                      {cam.resolution} · {cam.fps} fps
                      {cam.recording ? ' · REC' : ''}
                    </span>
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

                <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {cam.name}
                      </h2>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{cam.room}</span>
                    </div>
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
                            Mantenha <span className="font-mono">****</span> para preservar a senha
                            atual ou digite a nova senha.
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

      {fullscreenCam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4">
          <div className="w-full max-w-5xl overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3 text-white">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Eye className="h-4 w-4 text-slate-400" />
                <span>
                  {fullscreenCam.name} · {STREAM_LABELS[fullscreenCam.streamMode]} ·{' '}
                  <span className="font-mono">{fullscreenCam.hlsPath}</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFullscreenCamId(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label="Fechar visualização"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative aspect-video w-full bg-black">
              <img
                src={getFeedSrc(fullscreenCam).src}
                alt={fullscreenCam.name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs font-mono text-white">
                <span>{maskRtspUrlDisplay(fullscreenCam.rtspUrl)}</span>
                <span className="tabular-nums">{clockText}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
