import {
  CalendarClock,
  Check,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  CameraDevice,
  RecordingItem,
  RecordingProbeResponse,
  RecordingsListResponse,
} from '../types/hub';

interface RecordingsModuleProps {
  cameras: CameraDevice[];
  busyIds: Record<string, boolean>;
  initialCameraId?: string;
  showExportModal: boolean;
  onOpenExportModal: () => void;
  onCloseExportModal: () => void;
  onFetchRecordings: (filters?: {
    cameraId?: string;
    date?: string;
    type?: string;
    search?: string;
  }) => Promise<RecordingsListResponse>;
  onProbeRecording: (cameraId: string, relPath: string) => Promise<RecordingProbeResponse>;
  onGetStreamUrl: (cameraId: string, relPath: string) => string;
  onGetDownloadUrl: (cameraId: string, relPath: string) => string;
  onDeleteRecording: (cameraId: string, relPath: string) => Promise<unknown>;
  onDownloadClip: (payload: {
    cameraId: string;
    path: string;
    startSeconds: number;
    endSeconds: number;
  }) => Promise<string>;
  onExportRange: (payload: {
    cameraId: string;
    date: string;
    startTime: string;
    endTime: string;
  }) => Promise<string>;
}

const BYTES_PER_GB = 1024 ** 3;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDateLabel(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function RecordingsModule({
  cameras,
  busyIds,
  initialCameraId,
  showExportModal,
  onOpenExportModal,
  onCloseExportModal,
  onFetchRecordings,
  onProbeRecording,
  onGetStreamUrl,
  onGetDownloadUrl,
  onDeleteRecording,
  onDownloadClip,
  onExportRange,
}: RecordingsModuleProps) {
  const [data, setData] = useState<RecordingsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [cameraFilter, setCameraFilter] = useState<string>(initialCameraId || 'all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [probe, setProbe] = useState<RecordingProbeResponse | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [clipStart, setClipStart] = useState<number>(0);
  const [clipEnd, setClipEnd] = useState<number>(0);
  const [clipError, setClipError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Range export modal state
  const [rangeCameraId, setRangeCameraId] = useState<string>(
    initialCameraId && initialCameraId !== 'all' ? initialCameraId : cameras[0]?.id ?? '',
  );
  const [rangeDate, setRangeDate] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [rangeStartTime, setRangeStartTime] = useState<string>('08:00');
  const [rangeEndTime, setRangeEndTime] = useState<string>('08:30');
  const [rangeError, setRangeError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCameraId) {
      setCameraFilter(initialCameraId);
      if (initialCameraId !== 'all') {
        setRangeCameraId(initialCameraId);
      }
    }
  }, [initialCameraId]);

  useEffect(() => {
    if (!rangeCameraId && cameras[0]?.id) {
      setRangeCameraId(cameras[0].id);
    }
  }, [cameras, rangeCameraId]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 4000);
  };

  const loadRecordings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await onFetchRecordings({
        cameraId: cameraFilter,
        date: dateFilter,
        type: typeFilter,
        search: searchInput,
      });
      setData(res);
      setSelectedId((prev) => {
        if (prev && res.items.some((i) => i.id === prev)) return prev;
        return res.items[0]?.id ?? null;
      });
      if (res.dates.length > 0 && !res.dates.includes(rangeDate)) {
        setRangeDate(res.dates[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar gravações');
    } finally {
      setLoading(false);
    }
  }, [cameraFilter, dateFilter, onFetchRecordings, rangeDate, searchInput, typeFilter]);

  useEffect(() => {
    loadRecordings();
  }, [loadRecordings]);

  const selectedItem: RecordingItem | null = useMemo(() => {
    if (!data || !selectedId) return null;
    return data.items.find((i) => i.id === selectedId) ?? null;
  }, [data, selectedId]);

  useEffect(() => {
    let cancelled = false;
    setClipError(null);
    setClipStart(0);
    setClipEnd(0);
    setVideoDuration(0);
    setProbe(null);

    if (!selectedItem || !selectedItem.isVideo) return;

    onProbeRecording(selectedItem.cameraId, selectedItem.relativePath).then((info) => {
      if (cancelled) return;
      setProbe(info);
      if (info.durationSeconds && info.durationSeconds > 0) {
        setVideoDuration(info.durationSeconds);
        setClipStart(0);
        setClipEnd(Math.min(info.durationSeconds, 60));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [onProbeRecording, selectedItem]);

  const timelineDateKey = useMemo(() => {
    if (dateFilter !== 'all') return dateFilter;
    return selectedItem?.dateKey ?? data?.dates[0] ?? '';
  }, [dateFilter, selectedItem, data]);

  const timelineBlocks = useMemo(() => {
    if (!data || !timelineDateKey) return [];
    return data.items
      .filter((item) => item.dateKey === timelineDateKey)
      .map((item) => {
        const dt = new Date(item.modifiedAt);
        const startMinutes = dt.getHours() * 60 + dt.getMinutes();
        const durationMin = item.isVideo ? 10 : 3;
        const leftPct = Math.max(0, Math.min(99, (startMinutes / 1440) * 100));
        const widthPct = Math.max(0.8, Math.min(100 - leftPct, (durationMin / 1440) * 100));
        const kind: 'video' | 'motion' | 'snapshot' = !item.isVideo
          ? 'snapshot'
          : /mov|motion|alarm/i.test(item.fileName)
            ? 'motion'
            : 'video';
        return {item, leftPct, widthPct, kind, timeLabel: dt.toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'})};
      });
  }, [data, timelineDateKey]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, selectedItem]);

  const handleVideoLoadedMetadata = () => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
    const dur = videoRef.current?.duration;
    if (dur && Number.isFinite(dur) && dur > 0) {
      setVideoDuration(dur);
      setClipEnd((prev) => (prev > 0 && prev <= dur ? prev : Math.min(dur, 60)));
    }
  };

  const handleSetStartFromVideo = () => {
    const t = videoRef.current?.currentTime ?? 0;
    const rounded = Math.max(0, Math.floor(t));
    setClipStart(rounded);
    if (clipEnd <= rounded) {
      setClipEnd(videoDuration > 0 ? Math.min(videoDuration, rounded + 30) : rounded + 30);
    }
  };

  const handleSetEndFromVideo = () => {
    const t = videoRef.current?.currentTime ?? 0;
    const rounded = Math.max(1, Math.ceil(t));
    if (rounded <= clipStart) {
      setClipStart(Math.max(0, rounded - 10));
    }
    setClipEnd(videoDuration > 0 ? Math.min(videoDuration, rounded) : rounded);
  };

  const handleDownloadClip = async () => {
    if (!selectedItem || !selectedItem.isVideo) return;
    setClipError(null);
    if (clipEnd <= clipStart) {
      setClipError('O tempo final precisa ser maior que o tempo inicial.');
      return;
    }
    try {
      const filename = await onDownloadClip({
        cameraId: selectedItem.cameraId,
        path: selectedItem.relativePath,
        startSeconds: clipStart,
        endSeconds: clipEnd,
      });
      showToast(`Trecho baixado: ${filename}`);
    } catch (err) {
      setClipError(err instanceof Error ? err.message : 'Falha ao recortar trecho');
    }
  };

  const handleDelete = async (item: RecordingItem) => {
    setError(null);
    try {
      await onDeleteRecording(item.cameraId, item.relativePath);
      setConfirmDeleteId(null);
      showToast(`Arquivo "${item.fileName}" removido.`);
      await loadRecordings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir arquivo');
    }
  };

  const handleExportRangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRangeError(null);
    if (!rangeCameraId) {
      setRangeError('Selecione uma câmera.');
      return;
    }
    try {
      const filename = await onExportRange({
        cameraId: rangeCameraId,
        date: rangeDate,
        startTime: rangeStartTime,
        endTime: rangeEndTime,
      });
      onCloseExportModal();
      showToast(`Intervalo exportado: ${filename}`);
    } catch (err) {
      setRangeError(err instanceof Error ? err.message : 'Falha ao exportar intervalo');
    }
  };

  const camerasWithFiles = data?.cameras.filter((c) => c.fileCount > 0).length ?? 0;
  const clipBusy = Boolean(busyIds['rec-clip']);
  const rangeBusy = Boolean(busyIds['rec-export-range']);
  const maxSlider = Math.max(videoDuration, clipEnd, 1);
  const trimLeftPct = Math.min(100, (clipStart / maxSlider) * 100);
  const trimWidthPct = Math.max(0, Math.min(100 - trimLeftPct, ((clipEnd - clipStart) / maxSlider) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Gravações &amp; Exportação
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Assista aos arquivos salvos no servidor, recorte trechos exatos e baixe intervalos em MP4.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadRecordings}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => {
              setRangeError(null);
              onOpenExportModal();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
          >
            <CalendarClock className="h-3.5 w-3.5" />
            Exportar Intervalo
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Resumo */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Arquivos Listados</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {data?.totalCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {typeFilter === 'all' ? 'Vídeos e snapshots' : typeFilter === 'video' ? 'Apenas vídeos' : 'Apenas snapshots'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tamanho Total</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {formatBytes(data?.totalBytes ?? 0)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">No filtro atual</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Câmeras c/ Arquivo</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {camerasWithFiles}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            de {cameras.length} cadastrada(s)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Dias Disponíveis</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {data?.dates.length ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            {data?.dates[0] ? `Último: ${formatDateLabel(data.dates[0])}` : 'Sem registros'}
          </p>
        </div>
      </section>

      {/* Filtros */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Câmera
            </label>
            <select
              value={cameraFilter}
              onChange={(e) => setCameraFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Todas as câmeras</option>
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Data
            </label>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Todas as datas</option>
              {(data?.dates ?? []).map((d) => (
                <option key={d} value={d}>
                  {formatDateLabel(d)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Tipo
            </label>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Todos</option>
              <option value="video">Vídeos (.mp4, .mkv, .ts...)</option>
              <option value="image">Snapshots (.jpg)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Buscar arquivo
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Nome ou data..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Linha do Tempo 24h (estilo SIM Next Playback) */}
      {data && timelineDateKey && (
        <section className="rounded-xl border border-slate-200 bg-white px-5 py-4 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
              Linha do Tempo 24h ·{' '}
              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                {formatDateLabel(timelineDateKey)} ({timelineBlocks.length} registros)
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
                Contínua
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
                Movimento / Evento
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                Snapshot
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-red-600" />
                Selecionado
              </span>
            </div>
          </div>

          <div className="relative h-9 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
            {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
              <div
                key={h}
                style={{left: `${(h / 24) * 100}%`}}
                className="pointer-events-none absolute top-0 bottom-0 border-l border-slate-200/80 dark:border-slate-800"
              />
            ))}
            {timelineBlocks.map(({item, leftPct, widthPct, kind, timeLabel}) => {
              const isSelected = selectedItem?.id === item.id;
              const colorCls = isSelected
                ? 'bg-red-600 z-10'
                : kind === 'motion'
                  ? 'bg-amber-500 hover:bg-amber-400'
                  : kind === 'snapshot'
                    ? 'bg-emerald-500 hover:bg-emerald-400'
                    : 'bg-sky-500 hover:bg-sky-400';
              return (
                <button
                  key={`tl-${item.id}`}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  title={`${item.cameraName} · ${timeLabel} · ${item.fileName}`}
                  style={{left: `${leftPct}%`, width: `${widthPct}%`}}
                  className={`absolute top-1.5 bottom-1.5 rounded-[2px] transition-colors ${colorCls}`}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums">
            <span>00h</span>
            <span>03h</span>
            <span>06h</span>
            <span>09h</span>
            <span>12h</span>
            <span>15h</span>
            <span>18h</span>
            <span>21h</span>
            <span>24h</span>
          </div>
        </section>
      )}

      {/* Lista + Player / Cortador */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Lista */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white xl:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Arquivos Salvos
            </h2>
            {data?.recordingsDir && (
              <span className="font-mono text-xs text-slate-500 truncate max-w-[260px] dark:text-slate-400">
                {data.recordingsDir}
              </span>
            )}
          </div>

          {loading && !data ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Carregando gravações...
            </div>
          ) : !data || data.items.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Film className="mx-auto h-8 w-8 text-slate-400" />
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Nenhuma gravação encontrada
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto dark:text-slate-400">
                Ative o botão <strong>Gravar</strong> em uma câmera RTSP real para gerar segmentos
                automáticos em <span className="font-mono">recordings/&lt;id-da-camera&gt;/</span>{' '}
                ou ajuste os filtros acima.
              </p>
            </div>
          ) : (
            <div className="max-h-[600px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {data.items.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const isConfirming = confirmDeleteId === item.id;
                const isDeleting = Boolean(busyIds[`rec-del-${item.cameraId}-${item.relativePath}`]);

                return (
                  <div
                    key={item.id}
                    className={`flex flex-col gap-2 px-5 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      isSelected
                        ? 'bg-slate-100/90 dark:bg-slate-800/80'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <span className="mt-0.5 rounded-lg border border-slate-200 bg-white p-2 text-slate-600 shrink-0 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                        {item.isVideo ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <ImageIcon className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                          {item.fileName}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
                          {item.cameraName} · {new Date(item.modifiedAt).toLocaleString('pt-BR')} ·{' '}
                          {formatBytes(item.sizeBytes)}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0 pl-11 sm:pl-0">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleDelete(item)}
                            className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            {isDeleting ? 'Excluindo...' : 'Confirmar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md border border-slate-200 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            aria-label={`Reproduzir ${item.fileName}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={onGetDownloadUrl(item.cameraId, item.relativePath)}
                            download
                            aria-label={`Baixar ${item.fileName}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            aria-label={`Excluir ${item.fileName}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-white hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-900"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Player & Recortador */}
        <section className="xl:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 xl:sticky xl:top-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pré-visualização &amp; Recorte de Trecho
            </h2>

            {!selectedItem ? (
              <div className="flex aspect-video items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                Selecione uma gravação na lista para reproduzir ou recortar.
              </div>
            ) : (
              <>
                <div className="overflow-hidden rounded-lg bg-slate-950 aspect-video">
                  {selectedItem.isVideo ? (
                    <video
                      key={selectedItem.id}
                      ref={videoRef}
                      src={onGetStreamUrl(selectedItem.cameraId, selectedItem.relativePath)}
                      controls
                      preload="metadata"
                      onLoadedMetadata={handleVideoLoadedMetadata}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <img
                      src={onGetStreamUrl(selectedItem.cameraId, selectedItem.relativePath)}
                      alt={selectedItem.fileName}
                      className="h-full w-full object-contain"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <p className="font-mono text-xs font-medium text-slate-900 break-all dark:text-slate-100">
                    {selectedItem.fileName}
                  </p>
                  <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {selectedItem.cameraName} · {formatBytes(selectedItem.sizeBytes)}
                    {videoDuration > 0 ? ` · ${formatSeconds(videoDuration)}` : ''}
                    {probe?.width && probe?.height ? ` · ${probe.width}×${probe.height}` : ''}
                    {probe?.codec ? ` · ${probe.codec}` : ''}
                  </p>
                </div>

                {selectedItem.isVideo && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Velocidade
                    </span>
                    <div className="flex items-center gap-1">
                      {[0.5, 1, 2, 4, 8].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPlaybackSpeed(rate)}
                          className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                            playbackSpeed === rate
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800'
                          }`}
                        >
                          {rate}×
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedItem.isVideo && (
                  <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <Scissors className="h-3.5 w-3.5" />
                        Recortar Trecho (.mp4)
                      </span>
                      <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        Duração: {formatSeconds(Math.max(0, clipEnd - clipStart))}
                      </span>
                    </div>

                    {/* Barra visual do intervalo */}
                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="absolute top-0 bottom-0 rounded-full bg-slate-900 dark:bg-slate-100"
                        style={{left: `${trimLeftPct}%`, width: `${trimWidthPct}%`}}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            Início (seg)
                          </label>
                          <button
                            type="button"
                            onClick={handleSetStartFromVideo}
                            className="text-xs font-medium text-slate-600 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                          >
                            Tempo atual
                          </button>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={videoDuration > 0 ? Math.floor(videoDuration) : undefined}
                          step={1}
                          value={clipStart}
                          onChange={(e) => setClipStart(Math.max(0, Number(e.target.value) || 0))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <span className="mt-0.5 block font-mono text-xs text-slate-400 tabular-nums">
                          {formatSeconds(clipStart)}
                        </span>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            Fim (seg)
                          </label>
                          <button
                            type="button"
                            onClick={handleSetEndFromVideo}
                            className="text-xs font-medium text-slate-600 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                          >
                            Tempo atual
                          </button>
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={videoDuration > 0 ? Math.ceil(videoDuration) : undefined}
                          step={1}
                          value={clipEnd}
                          onChange={(e) => setClipEnd(Math.max(0, Number(e.target.value) || 0))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <span className="mt-0.5 block font-mono text-xs text-slate-400 tabular-nums">
                          {formatSeconds(clipEnd)}
                        </span>
                      </div>
                    </div>

                    {clipError && (
                      <p className="text-xs text-red-600 dark:text-red-400">{clipError}</p>
                    )}

                    <button
                      type="button"
                      disabled={clipBusy}
                      onClick={handleDownloadClip}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900"
                    >
                      {clipBusy ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Recortando trecho...
                        </>
                      ) : (
                        <>
                          <Scissors className="h-3.5 w-3.5" />
                          Baixar Trecho (.mp4)
                        </>
                      )}
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <a
                    href={onGetDownloadUrl(selectedItem.cameraId, selectedItem.relativePath)}
                    download
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar Completo
                  </a>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Modal Exportar por Intervalo */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Exportar Intervalo de Horário
              </h2>
              <button
                type="button"
                onClick={onCloseExportModal}
                aria-label="Fechar modal"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Combina automaticamente os segmentos gravados no período e gera um único arquivo MP4
              (limite de 2 horas por exportação).
            </p>

            <form onSubmit={handleExportRangeSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Câmera
                </label>
                <select
                  required
                  value={rangeCameraId}
                  onChange={(e) => setRangeCameraId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {cameras.length === 0 && <option value="">Nenhuma câmera cadastrada</option>}
                  {cameras.map((cam) => (
                    <option key={cam.id} value={cam.id}>
                      {cam.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Data
                </label>
                <input
                  type="date"
                  required
                  value={rangeDate}
                  onChange={(e) => setRangeDate(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Hora inicial
                  </label>
                  <input
                    type="time"
                    required
                    value={rangeStartTime}
                    onChange={(e) => setRangeStartTime(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Hora final
                  </label>
                  <input
                    type="time"
                    required
                    value={rangeEndTime}
                    onChange={(e) => setRangeEndTime(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {rangeError && (
                <p className="text-xs text-red-600 dark:text-red-400">{rangeError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCloseExportModal}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={rangeBusy || cameras.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900"
                >
                  {rangeBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Exportando...
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" />
                      Gerar e Baixar MP4
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
