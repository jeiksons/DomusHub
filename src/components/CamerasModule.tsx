import {
  Camera,
  Download,
  Eye,
  Maximize2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {CameraDevice, StreamMode} from '../types/hub';

interface CamerasModuleProps {
  cameras: CameraDevice[];
  busyIds: Record<string, boolean>;
  showAddModal: boolean;
  onOpenAddModal: () => void;
  onCloseAddModal: () => void;
  onUpdateConfig: (id: string, payload: Record<string, unknown>) => void;
  onCaptureSnapshot: (id: string) => void;
  onAddCamera: (payload: {
    name: string;
    room: string;
    rtspUrl: string;
    streamMode: StreamMode;
    resolution: string;
    motionDetection: boolean;
    recording: boolean;
  }) => Promise<void>;
  onDeleteCamera: (id: string) => void;
}

const STREAM_LABELS: Record<StreamMode, string> = {
  snapshot: 'Snapshots',
  hls: 'HLS (.m3u8)',
  webrtc: 'WebRTC',
};

export function CamerasModule({
  cameras,
  busyIds,
  showAddModal,
  onOpenAddModal,
  onCloseAddModal,
  onUpdateConfig,
  onCaptureSnapshot,
  onAddCamera,
  onDeleteCamera,
}: CamerasModuleProps) {
  const [clockText, setClockText] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR'),
  );
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [fullscreenCamId, setFullscreenCamId] = useState<string | null>(null);
  const [editingRtspId, setEditingRtspId] = useState<string | null>(null);
  const [rtspDraft, setRtspDraft] = useState<string>('');

  const [newName, setNewName] = useState('');
  const [newRoom, setNewRoom] = useState('Portão Social');
  const [newRtspUrl, setNewRtspUrl] = useState('rtsp://admin:senha@192.168.1.95:554/stream1');
  const [newStreamMode, setNewStreamMode] = useState<StreamMode>('hls');
  const [newResolution, setNewResolution] = useState('1920×1080');
  const [newMotion, setNewMotion] = useState(true);
  const [newRecording, setNewRecording] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString('pt-BR'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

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
    });
    setNewName('');
    onCloseAddModal();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Módulo Câmeras
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Ingestão RTSP convertida em fluxos HLS, WebRTC de baixa latência e snapshots em tempo
            real.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
          {cameras.filter((c) => c.online).length} fluxos ativos · {clockText}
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
            const isBroken = Boolean(brokenImages[cam.imageUrl]);
            const isEditingRtsp = editingRtspId === cam.id;

            return (
              <article
                key={cam.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
                  {!isBroken ? (
                    <img
                      src={cam.imageUrl}
                      alt={`Transmissão da câmera ${cam.name}`}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenImages((prev) => ({...prev, [cam.imageUrl]: true}))}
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
                    <span className="font-mono font-medium drop-shadow">
                      {cam.name} · {STREAM_LABELS[cam.streamMode]}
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
                              setEditingRtspId(null);
                            }}
                            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
                          >
                            Salvar
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs text-slate-500 truncate dark:text-slate-400">
                            {cam.rtspUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRtspId(cam.id);
                              setRtspDraft(cam.rtspUrl);
                            }}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-400 dark:hover:text-slate-100"
                          >
                            Editar RTSP
                          </button>
                        </div>
                      )}
                    </div>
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
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onCaptureSnapshot(cam.id)}
                        aria-label={`Atualizar snapshot de ${cam.name}`}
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
                <input
                  type="text"
                  required
                  value={newRtspUrl}
                  onChange={(e) => setNewRtspUrl(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Intelbras/Dahua: <span className="font-mono">/cam/realmonitor?channel=1&subtype=0</span> · Tapo/TP-Link: <span className="font-mono">/stream1</span>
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
                src={fullscreenCam.imageUrl}
                alt={fullscreenCam.name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs font-mono text-white">
                <span>{fullscreenCam.rtspUrl}</span>
                <span className="tabular-nums">{clockText}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
