import {
  AlertCircle,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  CameraDevice,
  MotionEvent,
  RecordingItem,
  RecordingProbeResponse,
  RecordingsListResponse,
} from '../types/hub';
import {RecordingsCalendar} from './RecordingsCalendar';

interface RecordingsModuleProps {
  cameras: CameraDevice[];
  motionEvents?: MotionEvent[];
  busyIds: Record<string, boolean>;
  initialCameraId?: string;
  initialMotionEvent?: MotionEvent | null;
  onConsumeInitialMotionEvent?: () => void;
  onGetMotionSnapshotUrl?: (path: string) => string;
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
  onGetThumbnailUrl?: (cameraId: string, relPath: string, seconds: number) => string;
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

const DEFAULT_SEGMENT_MIN = 15;
const FILENAME_STAMP_RE = /(\d{4})-(\d{2})-(\d{2})[_T ](\d{2})[-:](\d{2})[-:](\d{2})/;
const ZOOM_WINDOWS_MIN = [1440, 720, 360, 180, 60, 30, 15, 5] as const;

function formatZoomLabel(windowMin: number): string {
  if (windowMin >= 60) {
    const h = windowMin / 60;
    return `${h}h`;
  }
  return `${windowMin}m`;
}

function formatMinuteOfDay(minOfDay: number, includeSeconds = false): string {
  const clamped = Math.max(0, Math.min(1440, minOfDay));
  if (clamped >= 1440) return includeSeconds ? '24:00:00' : '24:00';
  const totalSec = Math.round(clamped * 60);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (includeSeconds) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getLocalDateKey(value: Date | string | number): string {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getLocalMinutesOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function getRecordingRangeMs(item: RecordingItem, fallbackMin = DEFAULT_SEGMENT_MIN): {startMs: number; endMs: number} {
  const modifiedMs = new Date(item.modifiedAt).getTime();
  const isActivelyRecording =
    item.isVideo && Number.isFinite(modifiedMs) && Date.now() - modifiedMs < 120_000;
  const match = FILENAME_STAMP_RE.exec(item.fileName);
  if (match) {
    const startMs = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
      0,
    ).getTime();
    if (Number.isFinite(startMs)) {
      const hasValidEnd =
        Number.isFinite(modifiedMs) &&
        modifiedMs > startMs &&
        modifiedMs - startMs <= 4 * 3600 * 1000;
      const baseEnd = hasValidEnd ? modifiedMs : startMs + fallbackMin * 60 * 1000;
      const endMs = isActivelyRecording ? Math.max(baseEnd, Date.now()) : baseEnd;
      return {startMs, endMs};
    }
  }
  const safeEnd = Number.isFinite(modifiedMs) ? modifiedMs : Date.now();
  const spanMs = item.isVideo ? fallbackMin * 60 * 1000 : 60 * 1000;
  return {startMs: safeEnd - spanMs, endMs: isActivelyRecording ? Math.max(safeEnd, Date.now()) : safeEnd};
}

function findMatchingVideoForMotion(
  ev: MotionEvent,
  items: RecordingItem[],
): {item: RecordingItem; seekSeconds: number; range: {startMs: number; endMs: number}} | null {
  const eventMs = new Date(ev.timestamp).getTime();
  if (!Number.isFinite(eventMs)) return null;

  let best: {item: RecordingItem; seekSeconds: number; range: {startMs: number; endMs: number}; diff: number} | null = null;
  for (const item of items) {
    if (!item.isVideo || item.cameraId !== ev.cameraId) continue;
    const range = getRecordingRangeMs(item);
    // Tolerância de -10s antes do início e +20s após mtimeMs (latência de RTSP / flush de buffer)
    if (eventMs >= range.startMs - 10_000 && eventMs <= range.endMs + 20_000) {
      const rawOffsetSec = Math.floor((eventMs - range.startMs) / 1000);
      const seekSeconds = Math.max(0, rawOffsetSec - 2);
      const diff =
        eventMs >= range.startMs && eventMs <= range.endMs
          ? 0
          : Math.min(Math.abs(eventMs - range.startMs), Math.abs(eventMs - range.endMs));
      if (!best || diff < best.diff) {
        best = {item, seekSeconds, range, diff};
      }
    }
  }

  return best ? {item: best.item, seekSeconds: best.seekSeconds, range: best.range} : null;
}

export function RecordingsModule({
  cameras,
  motionEvents = [],
  busyIds,
  initialCameraId,
  initialMotionEvent = null,
  onConsumeInitialMotionEvent,
  onGetMotionSnapshotUrl,
  showExportModal,
  onOpenExportModal,
  onCloseExportModal,
  onFetchRecordings,
  onProbeRecording,
  onGetStreamUrl,
  onGetThumbnailUrl,
  onGetDownloadUrl,
  onDeleteRecording,
  onDownloadClip,
  onExportRange,
}: RecordingsModuleProps) {
  const [data, setData] = useState<RecordingsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [cameraFilter, setCameraFilter] = useState<string>(
    initialMotionEvent?.cameraId ?? initialCameraId ?? 'all',
  );
  const [dateFilter, setDateFilter] = useState<string>(() =>
    initialMotionEvent ? getLocalDateKey(initialMotionEvent.timestamp) : 'all',
  );
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [filterTab, setFilterTab] = useState<'calendar' | 'filters'>('calendar');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [probe, setProbe] = useState<RecordingProbeResponse | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [mediaStatus, setMediaStatus] = useState<
    'idle' | 'loading' | 'buffering' | 'ready' | 'playing' | 'slow' | 'error'
  >('idle');
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loadElapsedSec, setLoadElapsedSec] = useState<number>(0);
  const [videoReloadKey, setVideoReloadKey] = useState<number>(0);
  const [clipStart, setClipStart] = useState<number>(0);
  const [clipEnd, setClipEnd] = useState<number>(0);
  const [clipError, setClipError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [activeMotionEvent, setActiveMotionEvent] = useState<MotionEvent | null>(null);
  const [motionNotice, setMotionNotice] = useState<{
    event: MotionEvent;
    matched: boolean;
    seekSeconds?: number;
    fileName?: string;
  } | null>(null);

  const [scenePreview, setScenePreview] = useState<{
    clientX: number;
    anchorTopY: number;
    title: string;
    timeLabel: string;
    subtitle?: string;
    pendingUrl: string | null;
    instant?: boolean;
  } | null>(null);
  const [activePreviewUrl, setActivePreviewUrl] = useState<string | null>(null);
  const [previewImgStatus, setPreviewImgStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [timelineHoverLine, setTimelineHoverLine] = useState<{camId: string; leftPct: number} | null>(null);
  const [trimHoverPct, setTrimHoverPct] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerSectionRef = useRef<HTMLElement | null>(null);
  const timelineTracksRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const pendingSeekRef = useRef<{itemId: string; seconds: number; autoPlay: boolean} | null>(null);
  const pendingJumpEventRef = useRef<MotionEvent | null>(null);
  const loadSeqRef = useRef<number>(0);

  // Debounce FFmpeg thumbnail requests while hovering across a video timeline
  const pendingPreviewUrl = scenePreview?.pendingUrl ?? null;
  const previewIsInstant = Boolean(scenePreview?.instant);
  useEffect(() => {
    if (!pendingPreviewUrl) {
      setActivePreviewUrl(null);
      setPreviewImgStatus('idle');
      return;
    }
    if (previewIsInstant) {
      setActivePreviewUrl((prev) => {
        if (prev === pendingPreviewUrl) return prev;
        setPreviewImgStatus('loading');
        return pendingPreviewUrl;
      });
      return;
    }
    const timer = window.setTimeout(() => {
      setActivePreviewUrl((prev) => {
        if (prev === pendingPreviewUrl) return prev;
        setPreviewImgStatus('loading');
        return pendingPreviewUrl;
      });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [pendingPreviewUrl, previewIsInstant]);

  useEffect(() => {
    if (!scenePreview) return;
    const hide = () => {
      setScenePreview(null);
      setTimelineHoverLine(null);
      setTrimHoverPct(null);
    };
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [scenePreview]);

  // Timeline zoom & pan state (window size in minutes + start offset in minutes of day)
  const [zoomIdx, setZoomIdx] = useState<number>(0);
  const [viewStartMin, setViewStartMin] = useState<number>(0);
  const windowMin = ZOOM_WINDOWS_MIN[zoomIdx] ?? 1440;
  const viewEndMin = Math.min(1440, viewStartMin + windowMin);
  const isZoomed = windowMin < 1440;

  const clampViewStart = useCallback((start: number, winMin: number) => {
    const maxStart = Math.max(0, 1440 - winMin);
    return Math.max(0, Math.min(maxStart, start));
  }, []);

  const setZoomAtMinute = useCallback(
    (nextIdxRaw: number, centerMin?: number) => {
      const nextIdx = Math.max(0, Math.min(ZOOM_WINDOWS_MIN.length - 1, nextIdxRaw));
      const nextWin = ZOOM_WINDOWS_MIN[nextIdx];
      setZoomIdx(nextIdx);
      setViewStartMin((prevStart) => {
        const anchor = centerMin ?? prevStart + windowMin / 2;
        return clampViewStart(anchor - nextWin / 2, nextWin);
      });
    },
    [clampViewStart, windowMin],
  );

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
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await onFetchRecordings({
        cameraId: cameraFilter,
        date: dateFilter,
        type: typeFilter,
        search: searchInput,
      });
      if (seq !== loadSeqRef.current) return;
      setData(res);
      setSelectedId((prev) => {
        const pinnedId = pendingSeekRef.current?.itemId;
        if (pinnedId && res.items.some((i) => i.id === pinnedId)) return pinnedId;
        if (prev && res.items.some((i) => i.id === prev)) return prev;
        if (pendingJumpEventRef.current) return prev;
        return res.items[0]?.id ?? null;
      });
      if (res.dates.length > 0) {
        setRangeDate((prev) => (res.dates.includes(prev) ? prev : res.dates[0]));
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Falha ao carregar gravações');
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [cameraFilter, dateFilter, onFetchRecordings, searchInput, typeFilter]);

  useEffect(() => {
    loadRecordings();
  }, [loadRecordings]);

  const selectedItem: RecordingItem | null = useMemo(() => {
    if (!data || !selectedId) return null;
    return data.items.find((i) => i.id === selectedId) ?? null;
  }, [data, selectedId]);

  const isHevcCodec = (codec?: string | null) =>
    Boolean(codec && /hevc|h265|hev1|hvc1/i.test(codec));

  const describeVideoFailure = useCallback(
    (
      videoEl: HTMLVideoElement | null,
      item: RecordingItem,
      probeInfo: RecordingProbeResponse | null,
    ): string => {
      if (item.sizeBytes === 0) {
        return 'Arquivo vazio (0 bytes). Provavelmente a gravação falhou ou foi interrompida.';
      }
      if (isHevcCodec(probeInfo?.codec)) {
        return 'Este vídeo está em H.265/HEVC, codec que este navegador não consegue reproduzir. Baixe o arquivo para assistir no VLC ou mude a câmera para H.264.';
      }
      const ageMs = Date.now() - new Date(item.modifiedAt).getTime();
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 120_000) {
        return 'Este arquivo ainda pode estar sendo gravado ou não foi finalizado. Aguarde alguns segundos e clique em "Tentar novamente".';
      }
      if (probeInfo && probeInfo.durationSeconds === null) {
        return 'Arquivo incompleto ou corrompido (sem duração/índice legível). Baixe o arquivo para verificar no VLC.';
      }
      switch (videoEl?.error?.code) {
        case 1:
          return 'O carregamento foi cancelado pelo navegador. Clique em "Tentar novamente".';
        case 2:
          return 'Falha de rede ao ler o vídeo no servidor. Verifique a conexão e tente novamente.';
        case 3:
          return 'Erro ao decodificar o vídeo (arquivo corrompido ou codec incompatível).';
        case 4:
          return 'Formato ou codec de vídeo não suportado por este navegador. Baixe o arquivo para abrir no VLC.';
        default:
          return 'Não foi possível reproduzir este vídeo no navegador. Tente novamente ou baixe o arquivo.';
      }
    },
    [],
  );

  const mediaStatusRef = useRef(mediaStatus);
  mediaStatusRef.current = mediaStatus;

  useEffect(() => {
    setMediaError(null);
    setLoadElapsedSec(0);
    if (videoRef.current) {
      videoRef.current.defaultMuted = true;
      videoRef.current.muted = true;
    }
    if (!selectedItem) {
      setMediaStatus('idle');
      return;
    }
    if (selectedItem.sizeBytes === 0) {
      setMediaStatus('error');
      setMediaError(
        selectedItem.isVideo
          ? 'Arquivo vazio (0 bytes). Provavelmente a gravação falhou ou foi interrompida.'
          : 'Arquivo de imagem vazio (0 bytes).',
      );
      return;
    }
    setMediaStatus('loading');
  }, [selectedItem, videoReloadKey]);

  const isVideoLoading = Boolean(
    selectedItem?.isVideo && (mediaStatus === 'loading' || mediaStatus === 'slow'),
  );

  useEffect(() => {
    if (!isVideoLoading) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setLoadElapsedSec(elapsed);
      if (elapsed >= 8) {
        setMediaStatus((prev) => (prev === 'loading' ? 'slow' : prev));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isVideoLoading, selectedItem?.id, videoReloadKey]);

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
      if (mediaStatusRef.current === 'error') {
        setMediaError(describeVideoFailure(videoRef.current, selectedItem, info));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [describeVideoFailure, onProbeRecording, selectedItem]);

  const timelineDates = useMemo(() => {
    const set = new Set<string>(data?.dates ?? []);
    if (data?.daySummary) {
      for (const key of Object.keys(data.daySummary)) set.add(key);
    }
    for (const ev of motionEvents) {
      if (cameraFilter !== 'all' && ev.cameraId !== cameraFilter) continue;
      set.add(getLocalDateKey(ev.timestamp));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data, motionEvents, cameraFilter]);

  const motionCountsByDate = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ev of motionEvents) {
      if (cameraFilter !== 'all' && ev.cameraId !== cameraFilter) continue;
      const key = getLocalDateKey(ev.timestamp);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [motionEvents, cameraFilter]);

  const effectiveDaySummary = useMemo(() => {
    if (data?.daySummary) return data.daySummary;
    const fallback: Record<string, {videoCount: number; imageCount: number; totalBytes: number}> = {};
    for (const item of data?.items ?? []) {
      const entry = fallback[item.dateKey] ?? {videoCount: 0, imageCount: 0, totalBytes: 0};
      if (item.isVideo) entry.videoCount += 1;
      else if (item.isImage) entry.imageCount += 1;
      entry.totalBytes += item.sizeBytes;
      fallback[item.dateKey] = entry;
    }
    return fallback;
  }, [data]);

  const timelineDateKey = useMemo(() => {
    if (dateFilter !== 'all') return dateFilter;
    if (activeMotionEvent) return getLocalDateKey(activeMotionEvent.timestamp);
    return selectedItem?.dateKey ?? timelineDates[0] ?? '';
  }, [dateFilter, activeMotionEvent, selectedItem, timelineDates]);

  const applySeekNow = useCallback((targetSeconds: number, autoPlay: boolean) => {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const clamped = dur !== null ? Math.max(0, Math.min(Math.max(0, dur - 0.5), targetSeconds)) : Math.max(0, targetSeconds);
    try {
      video.currentTime = clamped;
    } catch {
      // ignore if browser not ready yet
    }
    if (autoPlay) {
      void video.play().catch(() => {
        // autoplay may be blocked until user interaction
      });
    }
  }, []);

  const applyMatchedVideoJump = useCallback(
    (ev: MotionEvent, match: {item: RecordingItem; seekSeconds: number}) => {
      setActiveMotionEvent(ev);
      setMotionNotice({
        event: ev,
        matched: true,
        seekSeconds: match.seekSeconds,
        fileName: match.item.fileName,
      });

      if (selectedId === match.item.id && videoRef.current && videoRef.current.readyState >= 1) {
        pendingSeekRef.current = null;
        applySeekNow(match.seekSeconds, true);
      } else {
        pendingSeekRef.current = {
          itemId: match.item.id,
          seconds: match.seekSeconds,
          autoPlay: true,
        };
        setSelectedId(match.item.id);
      }
      playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    },
    [applySeekNow, selectedId],
  );

  const handleJumpToMotionEvent = useCallback(
    (ev: MotionEvent, itemsOverride?: RecordingItem[], allowCrossDayFallback = true) => {
      const pool = itemsOverride ?? data?.items ?? [];
      setActiveMotionEvent(ev);
      const match = findMatchingVideoForMotion(ev, pool);

      if (match) {
        applyMatchedVideoJump(ev, match);
        return;
      }

      if (allowCrossDayFallback) {
        // Fallback: busca em todos os dias dessa câmera (cobre travessia de meia-noite e diferença de fuso)
        void onFetchRecordings({cameraId: ev.cameraId, date: 'all', type: 'video'})
          .then((allRes) => {
            const crossMatch = findMatchingVideoForMotion(ev, allRes.items);
            if (crossMatch) {
              pendingSeekRef.current = {
                itemId: crossMatch.item.id,
                seconds: crossMatch.seekSeconds,
                autoPlay: true,
              };
              setMotionNotice({
                event: ev,
                matched: true,
                seekSeconds: crossMatch.seekSeconds,
                fileName: crossMatch.item.fileName,
              });
              setCameraFilter(ev.cameraId);
              if (crossMatch.item.dateKey !== dateFilter) {
                setDateFilter(crossMatch.item.dateKey);
              }
              setSelectedId(crossMatch.item.id);
              playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
            } else {
              setMotionNotice({event: ev, matched: false});
              playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
            }
          })
          .catch(() => {
            setMotionNotice({event: ev, matched: false});
            playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
          });
        return;
      }

      setMotionNotice({event: ev, matched: false});
      playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    },
    [applyMatchedVideoJump, data, dateFilter, onFetchRecordings],
  );

  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  // Trigger jump requested from Overview or Movimento & Eventos (busca direta e sem race condition)
  useEffect(() => {
    if (!initialMotionEvent) return;
    const targetEvent = initialMotionEvent;
    setActiveMotionEvent(targetEvent);
    pendingJumpEventRef.current = targetEvent;

    const evDate = getLocalDateKey(targetEvent.timestamp);
    setCameraFilter(targetEvent.cameraId);
    setDateFilter(evDate);
    setTypeFilter('all');
    setSearchInput('');

    let cancelled = false;
    void onFetchRecordings({cameraId: targetEvent.cameraId, date: 'all', type: 'video'})
      .then((allRes) => {
        if (cancelled) return;
        const match = findMatchingVideoForMotion(targetEvent, allRes.items);
        if (match) {
          pendingJumpEventRef.current = null;
          pendingSeekRef.current = {
            itemId: match.item.id,
            seconds: match.seekSeconds,
            autoPlay: true,
          };
          setMotionNotice({
            event: targetEvent,
            matched: true,
            seekSeconds: match.seekSeconds,
            fileName: match.item.fileName,
          });
          setDateFilter(match.item.dateKey);
          if (selectedIdRef.current === match.item.id && videoRef.current && videoRef.current.readyState >= 1) {
            pendingSeekRef.current = null;
            applySeekNow(match.seekSeconds, true);
          } else {
            setSelectedId(match.item.id);
          }
          playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
        } else {
          pendingJumpEventRef.current = null;
          setMotionNotice({event: targetEvent, matched: false});
          playerSectionRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
        }
      })
      .catch(() => {
        if (cancelled) return;
        pendingJumpEventRef.current = null;
        setMotionNotice({event: targetEvent, matched: false});
      })
      .finally(() => {
        if (!cancelled) {
          onConsumeInitialMotionEvent?.();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [applySeekNow, initialMotionEvent, onConsumeInitialMotionEvent, onFetchRecordings]);

  const getPreferredZoomCenterMin = useCallback((): number => {
    if (activeMotionEvent && getLocalDateKey(activeMotionEvent.timestamp) === timelineDateKey) {
      return getLocalMinutesOfDay(new Date(activeMotionEvent.timestamp).getTime());
    }
    if (selectedItem && selectedItem.dateKey === timelineDateKey) {
      const range = getRecordingRangeMs(selectedItem);
      return getLocalMinutesOfDay((range.startMs + range.endMs) / 2);
    }
    return viewStartMin + windowMin / 2;
  }, [activeMotionEvent, selectedItem, timelineDateKey, viewStartMin, windowMin]);

  // Keep jumped-to motion events visible inside the current zoom window (only when the active event changes)
  const lastCenteredEventIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeMotionEvent) {
      lastCenteredEventIdRef.current = null;
      return;
    }
    if (lastCenteredEventIdRef.current === activeMotionEvent.id) return;
    lastCenteredEventIdRef.current = activeMotionEvent.id;
    if (!isZoomed) return;
    if (getLocalDateKey(activeMotionEvent.timestamp) !== timelineDateKey) return;
    const minOfDay = getLocalMinutesOfDay(new Date(activeMotionEvent.timestamp).getTime());
    if (minOfDay < viewStartMin || minOfDay > viewEndMin) {
      setViewStartMin(clampViewStart(minOfDay - windowMin / 2, windowMin));
    }
  }, [activeMotionEvent, clampViewStart, isZoomed, timelineDateKey, viewEndMin, viewStartMin, windowMin]);

  // Ctrl/Cmd + mouse wheel zoom centered on cursor inside the timeline tracks
  useEffect(() => {
    const el = timelineTracksRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const labelOffsetPx = window.innerWidth >= 640 ? 188 : 0;
      const trackWidth = Math.max(1, rect.width - labelOffsetPx);
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - labelOffsetPx) / trackWidth));
      const cursorMin = viewStartMin + ratio * windowMin;
      const delta = e.deltaY < 0 ? 1 : -1;
      const nextIdx = Math.max(0, Math.min(ZOOM_WINDOWS_MIN.length - 1, zoomIdx + delta));
      if (nextIdx === zoomIdx) return;
      const nextWin = ZOOM_WINDOWS_MIN[nextIdx];
      setZoomIdx(nextIdx);
      setViewStartMin(clampViewStart(cursorMin - ratio * nextWin, nextWin));
    };
    el.addEventListener('wheel', handleWheel, {passive: false});
    return () => el.removeEventListener('wheel', handleWheel);
  }, [clampViewStart, viewStartMin, windowMin, zoomIdx]);

  const timelineAxisTicks = useMemo(() => {
    if (!isZoomed) {
      return [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => ({
        key: `tick-${h}`,
        leftPct: (h / 24) * 100,
        label: `${String(h).padStart(2, '0')}h`,
      }));
    }
    const tickCount = 8;
    const includeSeconds = windowMin <= 15;
    return Array.from({length: tickCount + 1}, (_, idx) => {
      const ratio = idx / tickCount;
      const min = viewStartMin + ratio * windowMin;
      return {
        key: `tick-${idx}`,
        leftPct: ratio * 100,
        label: formatMinuteOfDay(min, includeSeconds),
      };
    });
  }, [isZoomed, viewStartMin, windowMin]);

  const timelineLanes = useMemo(() => {
    if (!timelineDateKey) return [];
    const itemsOnDay = (data?.items ?? []).filter((item) => item.dateKey === timelineDateKey);
    const eventsOnDay = motionEvents.filter((ev) => getLocalDateKey(ev.timestamp) === timelineDateKey);

    const visibleCameras =
      cameraFilter !== 'all'
        ? cameras.filter((c) => c.id === cameraFilter)
        : cameras;

    const lanes = visibleCameras.map((cam) => {
      const allBlocks = itemsOnDay
        .filter((item) => item.cameraId === cam.id)
        .map((item) => {
          const range = getRecordingRangeMs(item);
          const rawStartMin = getLocalMinutesOfDay(range.startMs);
          const rawEndMin = getLocalMinutesOfDay(range.endMs);
          const wrapsMidnight = range.endMs > range.startMs && rawEndMin < rawStartMin;
          const segStartMin = rawStartMin;
          const segEndMin = wrapsMidnight
            ? 1440
            : Math.min(1440, Math.max(segStartMin + (item.isVideo ? 6 : 2), rawEndMin));
          const kind: 'video' | 'snapshot' = item.isVideo ? 'video' : 'snapshot';
          const startLabel = new Date(range.startMs).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          });
          const endLabel = new Date(range.endMs).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          });
          return {item, segStartMin, segEndMin, range, kind, timeLabel: `${startLabel}–${endLabel}`};
        });

      const blocks = allBlocks
        .filter((b) => b.segEndMin >= viewStartMin && b.segStartMin <= viewEndMin)
        .map((b) => {
          const clippedStart = Math.max(b.segStartMin, viewStartMin);
          const clippedEnd = Math.min(b.segEndMin, viewEndMin);
          const leftPct = Math.max(0, Math.min(99.5, ((clippedStart - viewStartMin) / windowMin) * 100));
          const widthPct = Math.max(0.6, Math.min(100 - leftPct, ((clippedEnd - clippedStart) / windowMin) * 100));
          return {
            item: b.item,
            leftPct,
            widthPct,
            kind: b.kind,
            timeLabel: b.timeLabel,
            segStartMin: b.segStartMin,
            segEndMin: b.segEndMin,
            range: b.range,
          };
        });

      const allMarkers = eventsOnDay
        .filter((ev) => ev.cameraId === cam.id)
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
        .map((ev) => {
          const evMs = new Date(ev.timestamp).getTime();
          const minOfDay = getLocalMinutesOfDay(evMs);
          const match = findMatchingVideoForMotion(ev, itemsOnDay);
          const timeLabel = new Date(evMs).toLocaleTimeString('pt-BR');
          return {ev, minOfDay, timeLabel, hasVideo: Boolean(match), seekSeconds: match?.seekSeconds ?? null};
        });

      const markers = allMarkers
        .filter((m) => m.minOfDay >= viewStartMin && m.minOfDay <= viewEndMin)
        .map((m) => {
          const leftPct = Math.max(0.6, Math.min(99.4, ((m.minOfDay - viewStartMin) / windowMin) * 100));
          return {ev: m.ev, leftPct, timeLabel: m.timeLabel, hasVideo: m.hasVideo, seekSeconds: m.seekSeconds};
        });

      return {cam, blocks, markers, totalBlocks: allBlocks.length, totalMarkers: allMarkers.length, allBlocks, allMarkers};
    });

    // Prioritize cameras with recordings or motion detections on the selected date
    return lanes.sort((a, b) => {
      const scoreA = a.totalMarkers * 10 + a.totalBlocks;
      const scoreB = b.totalMarkers * 10 + b.totalBlocks;
      if (scoreA !== scoreB) return scoreB - scoreA;
      return a.cam.name.localeCompare(b.cam.name);
    });
  }, [cameraFilter, cameras, data, motionEvents, timelineDateKey, viewEndMin, viewStartMin, windowMin]);

  const minimapOverview = useMemo(() => {
    const blocks: Array<{key: string; leftPct: number; widthPct: number}> = [];
    const markers: Array<{key: string; leftPct: number}> = [];
    for (const lane of timelineLanes) {
      for (const b of lane.allBlocks) {
        const leftPct = Math.max(0, Math.min(99.5, (b.segStartMin / 1440) * 100));
        const widthPct = Math.max(0.5, Math.min(100 - leftPct, ((b.segEndMin - b.segStartMin) / 1440) * 100));
        blocks.push({key: `mm-b-${b.item.id}`, leftPct, widthPct});
      }
      for (const m of lane.allMarkers) {
        markers.push({key: `mm-m-${m.ev.id}`, leftPct: Math.max(0.3, Math.min(99.7, (m.minOfDay / 1440) * 100))});
      }
    }
    return {blocks, markers};
  }, [timelineLanes]);

  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = minimapRef.current;
    if (!el || !isZoomed) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const updateFromClientX = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const targetCenter = ratio * 1440;
      setViewStartMin(clampViewStart(targetCenter - windowMin / 2, windowMin));
    };
    updateFromClientX(e.clientX);

    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const timelineTotals = useMemo(() => {
    let recordings = 0;
    let detections = 0;
    for (const lane of timelineLanes) {
      recordings += lane.totalBlocks;
      detections += lane.totalMarkers;
    }
    return {recordings, detections};
  }, [timelineLanes]);

  const selectedVideoMotions = useMemo(() => {
    if (!selectedItem || !selectedItem.isVideo) return [];
    const range = getRecordingRangeMs(selectedItem);
    return motionEvents
      .filter((ev) => {
        if (ev.cameraId !== selectedItem.cameraId) return false;
        const evMs = new Date(ev.timestamp).getTime();
        return evMs >= range.startMs - 5000 && evMs <= range.endMs + 5000;
      })
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .map((ev) => {
        const evMs = new Date(ev.timestamp).getTime();
        const seekSeconds = Math.max(0, Math.floor((evMs - range.startMs) / 1000) - 2);
        return {
          ev,
          seekSeconds,
          timeLabel: new Date(evMs).toLocaleTimeString('pt-BR'),
        };
      });
  }, [motionEvents, selectedItem]);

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
    const pending = pendingSeekRef.current;
    if (pending && selectedItem && pending.itemId === selectedItem.id) {
      pendingSeekRef.current = null;
      applySeekNow(pending.seconds, pending.autoPlay);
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

      {/* Buscador & Calendário de Gravações */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setFilterTab('calendar')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filterTab === 'calendar'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              Calendário
            </button>
            <button
              type="button"
              onClick={() => setFilterTab('filters')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filterTab === 'filters'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filtros &amp; Busca
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={cameraFilter}
              onChange={(e) => setCameraFilter(e.target.value)}
              aria-label="Filtrar por câmera"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Todas as câmeras</option>
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name}
                </option>
              ))}
            </select>
            {dateFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter('all');
                  setActiveMotionEvent(null);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {formatDateLabel(dateFilter)}
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <div className={filterTab === 'calendar' ? 'p-3' : 'p-4'}>
          {filterTab === 'calendar' ? (
            <RecordingsCalendar
              selectedDate={dateFilter}
              daySummary={effectiveDaySummary}
              motionCountsByDate={motionCountsByDate}
              onSelectDate={(key) => {
                setDateFilter(key);
                setActiveMotionEvent(null);
                setZoomIdx(0);
                setViewStartMin(0);
              }}
            />
          ) : (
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
                  onChange={(e) => {
                    setDateFilter(e.target.value);
                    setActiveMotionEvent(null);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="all">Todas as datas</option>
                  {timelineDates.map((d) => (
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
          )}
        </div>
      </section>

      {/* Linha do Tempo 24h dividida por câmera com zoom e marcações de movimento */}
      {timelineDateKey && timelineLanes.length > 0 && (
        <section
          aria-label="Linha do Tempo por Câmera"
          className="rounded-xl border border-slate-200 bg-white px-5 py-4 space-y-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display font-semibold text-slate-900 dark:text-slate-100">
                Linha do Tempo 24h ·{' '}
                <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                  {formatDateLabel(timelineDateKey)}
                </span>
              </span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                ({timelineTotals.recordings} gravação(ões) ·{' '}
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  {timelineTotals.detections} detecção(ões)
                </span>
                )
              </span>
            </div>

            {/* Controles de Zoom */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950"
                title="Dica: segure Ctrl + rolagem do mouse sobre a linha do tempo para dar zoom no ponteiro"
              >
                <button
                  type="button"
                  disabled={zoomIdx <= 0}
                  onClick={() => setZoomAtMinute(zoomIdx - 1, getPreferredZoomCenterMin())}
                  aria-label="Diminuir zoom da linha do tempo"
                  className="rounded-md p-1 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-35 disabled:hover:bg-transparent dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[42px] px-1.5 text-center font-mono text-[11px] font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  {formatZoomLabel(windowMin)}
                </span>
                <button
                  type="button"
                  disabled={zoomIdx >= ZOOM_WINDOWS_MIN.length - 1}
                  onClick={() => setZoomAtMinute(zoomIdx + 1, getPreferredZoomCenterMin())}
                  aria-label="Aumentar zoom da linha do tempo"
                  className="rounded-md p-1 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-35 disabled:hover:bg-transparent dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="hidden items-center gap-1 sm:flex">
                {[0, 2, 4, 6].map((idx) => {
                  const active = zoomIdx === idx;
                  return (
                    <button
                      key={`zp-${idx}`}
                      type="button"
                      onClick={() => setZoomAtMinute(idx, getPreferredZoomCenterMin())}
                      className={`rounded-md border px-2 py-1 font-mono text-[10px] font-medium tabular-nums transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
                      }`}
                    >
                      {formatZoomLabel(ZOOM_WINDOWS_MIN[idx])}
                    </button>
                  );
                })}
              </div>

              {isZoomed && (
                <button
                  type="button"
                  onClick={() => {
                    setZoomIdx(0);
                    setViewStartMin(0);
                  }}
                  title="Voltar para visão completa de 24h"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3 w-3" />
                  24h
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
                Gravação
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500 ring-1 ring-amber-300" />
                Movimento (clique p/ ver vídeo)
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
            {isZoomed && (
              <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                Janela: {formatMinuteOfDay(viewStartMin, windowMin <= 15)} – {formatMinuteOfDay(viewEndMin, windowMin <= 15)}
              </span>
            )}
          </div>

          <div ref={timelineTracksRef} className="space-y-2">
            {timelineLanes.map(({cam, blocks, markers, totalBlocks, totalMarkers}) => {
              const isCamFiltered = cameraFilter === cam.id;
              return (
                <div
                  key={`lane-${cam.id}`}
                  className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setCameraFilter(isCamFiltered ? 'all' : cam.id)}
                    title={isCamFiltered ? 'Mostrar todas as câmeras' : `Filtrar por ${cam.name}`}
                    className={`flex w-full shrink-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors sm:w-44 ${
                      isCamFiltered
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-semibold leading-tight">{cam.name}</p>
                      <p
                        className={`truncate font-mono text-[10px] leading-tight tabular-nums ${
                          isCamFiltered
                            ? 'text-slate-300 dark:text-slate-600'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {totalBlocks} arq ·{' '}
                        <span
                          className={
                            totalMarkers > 0 && !isCamFiltered
                              ? 'font-semibold text-amber-600 dark:text-amber-400'
                              : ''
                          }
                        >
                          {totalMarkers} mov
                        </span>
                      </p>
                    </div>
                  </button>

                  <div
                    onMouseLeave={() => {
                      setScenePreview(null);
                      setTimelineHoverLine(null);
                    }}
                    className="relative h-10 w-full flex-1 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950"
                  >
                    {timelineAxisTicks.slice(0, -1).map((tick) => (
                      <div
                        key={tick.key}
                        style={{left: `${tick.leftPct}%`}}
                        className="pointer-events-none absolute top-0 bottom-0 border-l border-slate-200/80 dark:border-slate-800"
                      />
                    ))}

                    {timelineHoverLine && timelineHoverLine.camId === cam.id && (
                      <div
                        style={{left: `${timelineHoverLine.leftPct}%`}}
                        className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-slate-900/75 dark:bg-white/80"
                      />
                    )}

                    {blocks.length === 0 && markers.length === 0 && (
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[10px] text-slate-400">
                        {isZoomed
                          ? totalBlocks > 0 || totalMarkers > 0
                            ? 'Nenhum evento neste intervalo de zoom'
                            : 'Sem gravações ou detecções neste dia'
                          : 'Sem gravações ou detecções neste dia'}
                      </span>
                    )}

                    {/* Segmentos gravados */}
                    {blocks.map(({item, leftPct, widthPct, kind, timeLabel, segStartMin, segEndMin, range}) => {
                      const isSelected = selectedItem?.id === item.id;
                      const colorCls = isSelected
                        ? 'bg-red-600 z-10'
                        : kind === 'snapshot'
                          ? 'bg-emerald-500 hover:bg-emerald-400'
                          : 'bg-sky-500 hover:bg-sky-400';

                      const computeCursorMoment = (e: React.MouseEvent<HTMLButtonElement>) => {
                        const track = e.currentTarget.parentElement;
                        const trackRect = track?.getBoundingClientRect();
                        const segDurationSec = Math.max(1, (range.endMs - range.startMs) / 1000);
                        if (!trackRect || trackRect.width <= 0) {
                          return {
                            seekSec: 0,
                            clockLabel: timeLabel,
                            trackLeftPct: leftPct,
                            anchorTopY: e.currentTarget.getBoundingClientRect().top,
                          };
                        }
                        const relTrack = Math.max(0, Math.min(1, (e.clientX - trackRect.left) / trackRect.width));
                        const cursorMin = viewStartMin + relTrack * windowMin;
                        const segSpanMin = Math.max(0.01, segEndMin - segStartMin);
                        const segFrac = Math.max(0, Math.min(1, (cursorMin - segStartMin) / segSpanMin));
                        const seekSec = Math.max(0, Math.min(segDurationSec, segFrac * segDurationSec));
                        const cursorMs = range.startMs + seekSec * 1000;
                        const clockLabel = new Date(cursorMs).toLocaleTimeString('pt-BR');
                        return {
                          seekSec,
                          clockLabel,
                          trackLeftPct: relTrack * 100,
                          anchorTopY: trackRect.top,
                        };
                      };

                      return (
                        <button
                          key={`tl-${item.id}`}
                          type="button"
                          onMouseMove={(e) => {
                            const {seekSec, clockLabel, trackLeftPct, anchorTopY} = computeCursorMoment(e);
                            setTimelineHoverLine({camId: cam.id, leftPct: trackLeftPct});
                            if (kind === 'video') {
                              const thumbUrl = onGetThumbnailUrl
                                ? onGetThumbnailUrl(item.cameraId, item.relativePath, seekSec)
                                : null;
                              setScenePreview({
                                clientX: e.clientX,
                                anchorTopY,
                                title: cam.name,
                                timeLabel: clockLabel,
                                subtitle: `Clique para ir para ${formatSeconds(seekSec)}`,
                                pendingUrl: thumbUrl,
                                instant: false,
                              });
                            } else {
                              setScenePreview({
                                clientX: e.clientX,
                                anchorTopY,
                                title: `${cam.name} · Snapshot`,
                                timeLabel: clockLabel,
                                subtitle: item.fileName,
                                pendingUrl: onGetStreamUrl(item.cameraId, item.relativePath),
                                instant: true,
                              });
                            }
                          }}
                          onMouseLeave={() => {
                            setScenePreview(null);
                            setTimelineHoverLine(null);
                          }}
                          onClick={(e) => {
                            const {seekSec} = computeCursorMoment(e);
                            setActiveMotionEvent(null);
                            setMotionNotice(null);
                            if (kind === 'video' && seekSec > 1) {
                              if (selectedId === item.id && videoRef.current && videoRef.current.readyState >= 1) {
                                pendingSeekRef.current = null;
                                applySeekNow(seekSec, true);
                              } else {
                                pendingSeekRef.current = {
                                  itemId: item.id,
                                  seconds: seekSec,
                                  autoPlay: true,
                                };
                                setSelectedId(item.id);
                              }
                            } else {
                              pendingSeekRef.current = null;
                              setSelectedId(item.id);
                            }
                          }}
                          style={{left: `${leftPct}%`, width: `${widthPct}%`}}
                          className={`absolute top-2.5 bottom-2 rounded-[2px] cursor-pointer transition-colors ${colorCls}`}
                        />
                      );
                    })}

                    {/* Marcações de detecção de movimento */}
                    {markers.map(({ev, leftPct, timeLabel, hasVideo}) => {
                      const isSelected = activeMotionEvent?.id === ev.id;
                      return (
                        <button
                          key={`mv-${ev.id}`}
                          type="button"
                          onMouseEnter={(e) => {
                            const trackRect = e.currentTarget.parentElement?.getBoundingClientRect();
                            const snapUrl =
                              ev.snapshotUrl && onGetMotionSnapshotUrl
                                ? onGetMotionSnapshotUrl(ev.snapshotUrl)
                                : null;
                            setTimelineHoverLine({camId: cam.id, leftPct});
                            setScenePreview({
                              clientX: e.clientX,
                              anchorTopY: trackRect?.top ?? e.currentTarget.getBoundingClientRect().top,
                              title: `${cam.name} · Movimento`,
                              timeLabel,
                              subtitle: `Intensidade ${ev.intensity.toFixed(1)}%${
                                hasVideo ? ' · Clique para ver vídeo' : ' · Só snapshot'
                              }`,
                              pendingUrl: snapUrl,
                              instant: true,
                            });
                          }}
                          onMouseLeave={() => {
                            setScenePreview(null);
                            setTimelineHoverLine(null);
                          }}
                          onClick={() => handleJumpToMotionEvent(ev)}
                          aria-label={`Movimento em ${cam.name} às ${timeLabel}`}
                          style={{left: `${leftPct}%`}}
                          className={`group absolute top-0 bottom-0 z-20 -translate-x-1/2 flex flex-col items-center justify-start focus:outline-none ${
                            isSelected ? 'z-30' : ''
                          }`}
                        >
                          <span
                            className={`mt-0.5 h-2.5 w-2.5 rounded-full border transition-transform group-hover:scale-125 ${
                              isSelected
                                ? 'scale-125 border-white bg-red-600 ring-2 ring-red-400'
                                : hasVideo
                                  ? 'border-white bg-amber-500 dark:border-slate-950'
                                  : 'border-white bg-amber-300/90 dark:border-slate-950'
                            }`}
                          />
                          <span
                            className={`w-[2px] flex-1 ${
                              isSelected
                                ? 'bg-red-600'
                                : hasVideo
                                  ? 'bg-amber-500 group-hover:bg-amber-400'
                                  : 'bg-amber-400/70'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums sm:pl-[188px]">
            {timelineAxisTicks.map((tick) => (
              <span key={`lbl-${tick.key}`}>{tick.label}</span>
            ))}
          </div>

          {/* Barra panorâmica (minimapa 24h) para navegar quando com zoom */}
          {isZoomed && (
            <div className="flex items-center gap-2 pt-1 sm:pl-[188px]">
              <button
                type="button"
                disabled={viewStartMin <= 0}
                onClick={() => setViewStartMin((prev) => clampViewStart(prev - windowMin * 0.5, windowMin))}
                aria-label="Voltar na linha do tempo"
                className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <div
                ref={minimapRef}
                onPointerDown={handleMinimapPointerDown}
                role="slider"
                aria-label="Navegar na janela de 24 horas"
                aria-valuemin={0}
                aria-valuemax={1440}
                aria-valuenow={Math.round(viewStartMin)}
                title="Clique ou arraste para mover o trecho com zoom"
                className="relative h-6 flex-1 cursor-ew-resize overflow-hidden rounded-md border border-slate-200 bg-slate-100 select-none touch-none dark:border-slate-700 dark:bg-slate-950"
              >
                {minimapOverview.blocks.map((b) => (
                  <span
                    key={b.key}
                    style={{left: `${b.leftPct}%`, width: `${b.widthPct}%`}}
                    className="pointer-events-none absolute top-1.5 bottom-1.5 rounded-[1px] bg-sky-400/55"
                  />
                ))}
                {minimapOverview.markers.map((m) => (
                  <span
                    key={m.key}
                    style={{left: `${m.leftPct}%`}}
                    className="pointer-events-none absolute top-0.5 bottom-0.5 w-[2px] -translate-x-1/2 bg-amber-500"
                  />
                ))}
                <div
                  style={{
                    left: `${(viewStartMin / 1440) * 100}%`,
                    width: `${Math.max(1.5, (windowMin / 1440) * 100)}%`,
                  }}
                  className="pointer-events-none absolute top-0 bottom-0 rounded-sm border-2 border-slate-900 bg-slate-900/10 dark:border-sky-400 dark:bg-sky-400/15"
                />
              </div>

              <button
                type="button"
                disabled={viewEndMin >= 1440}
                onClick={() => setViewStartMin((prev) => clampViewStart(prev + windowMin * 0.5, windowMin))}
                aria-label="Avançar na linha do tempo"
                className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {motionNotice && (
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                motionNotice.matched
                  ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {motionNotice.event.snapshotUrl && onGetMotionSnapshotUrl ? (
                  <img
                    src={onGetMotionSnapshotUrl(motionNotice.event.snapshotUrl)}
                    alt={`Detecção em ${motionNotice.event.cameraName}`}
                    className="h-10 w-16 shrink-0 rounded object-cover border border-black/10"
                  />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <div className="min-w-0">
                  <p className="font-medium">
                    {motionNotice.event.cameraName} ·{' '}
                    <span className="font-mono tabular-nums">
                      {new Date(motionNotice.event.timestamp).toLocaleString('pt-BR')}
                    </span>{' '}
                    ({motionNotice.event.intensity.toFixed(1)}%)
                  </p>
                  <p className="text-[11px] opacity-85 truncate">
                    {motionNotice.matched
                      ? `Abrindo vídeo ${motionNotice.fileName} em ${formatSeconds(motionNotice.seekSeconds ?? 0)}.`
                      : 'Nenhum vídeo gravado neste horário para esta câmera (confira se a gravação estava ativa).'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMotionNotice(null)}
                aria-label="Fechar aviso"
                className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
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
                    aria-current={isSelected ? 'true' : undefined}
                    className={`flex flex-col gap-2 border-l-4 px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      isSelected
                        ? 'border-l-red-600 bg-red-50/90 dark:border-l-red-500 dark:bg-red-950/35'
                        : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <span
                        className={`mt-0.5 rounded-lg border p-2 shrink-0 transition-colors ${
                          isSelected
                            ? 'border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-600'
                            : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                        }`}
                      >
                        {item.isVideo ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <ImageIcon className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p
                            className={`truncate font-mono text-xs ${
                              isSelected
                                ? 'font-semibold text-red-900 dark:text-red-200'
                                : 'font-medium text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {item.fileName}
                          </p>
                          {isSelected && (
                            <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                              {item.isVideo ? 'Assistindo' : 'Selecionada'}
                            </span>
                          )}
                        </div>
                        <p
                          className={`mt-0.5 text-xs font-mono tabular-nums ${
                            isSelected
                              ? 'text-red-800/80 dark:text-red-200/75'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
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
                            className={`rounded-lg border p-1.5 transition-colors ${
                              isSelected
                                ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                                : 'border-slate-200 text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900'
                            }`}
                          >
                            <Play className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={onGetDownloadUrl(item.cameraId, item.relativePath)}
                            download
                            aria-label={`Baixar ${item.fileName}`}
                            className="rounded-lg border border-slate-200 bg-white/80 p-1.5 text-slate-700 hover:bg-white dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:bg-slate-900"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            aria-label={`Excluir ${item.fileName}`}
                            className="rounded-lg border border-slate-200 bg-white/80 p-1.5 text-slate-500 hover:bg-white hover:text-red-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:bg-slate-900"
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
        <section ref={playerSectionRef} className="xl:col-span-5">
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
                <div className="relative overflow-hidden rounded-lg bg-slate-950 aspect-video">
                  {selectedItem.isVideo ? (
                    <>
                      <video
                        key={`${selectedItem.id}-${videoReloadKey}`}
                        ref={videoRef}
                        src={onGetStreamUrl(selectedItem.cameraId, selectedItem.relativePath)}
                        controls
                        muted
                        preload="auto"
                        onLoadStart={() => {
                          if (selectedItem.sizeBytes === 0) return;
                          setMediaError(null);
                          setLoadElapsedSec(0);
                          setMediaStatus('loading');
                        }}
                        onLoadedMetadata={handleVideoLoadedMetadata}
                        onLoadedData={() =>
                          setMediaStatus((prev) => (prev === 'playing' || prev === 'error' ? prev : 'ready'))
                        }
                        onCanPlay={() =>
                          setMediaStatus((prev) => (prev === 'playing' || prev === 'error' ? prev : 'ready'))
                        }
                        onPlaying={() => {
                          setMediaError(null);
                          setMediaStatus('playing');
                        }}
                        onPause={() =>
                          setMediaStatus((prev) => (prev === 'error' ? prev : 'ready'))
                        }
                        onWaiting={() =>
                          setMediaStatus((prev) =>
                            prev === 'ready' || prev === 'playing' ? 'buffering' : prev,
                          )
                        }
                        onStalled={() =>
                          setMediaStatus((prev) =>
                            prev === 'ready' || prev === 'playing' ? 'buffering' : prev,
                          )
                        }
                        onError={(e) => {
                          setMediaStatus('error');
                          setMediaError(describeVideoFailure(e.currentTarget, selectedItem, probe));
                        }}
                        className="h-full w-full object-contain"
                      />

                      {mediaStatus === 'loading' && (
                        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-12 flex flex-col items-center justify-center gap-2 bg-slate-950/70 px-4 text-center backdrop-blur-[1px]">
                          <Loader2 className="h-7 w-7 animate-spin text-sky-400" />
                          <p className="text-xs font-semibold text-white">
                            Carregando vídeo...
                          </p>
                          <p className="font-mono text-[11px] text-slate-300 tabular-nums">
                            Aguardando resposta do arquivo ({loadElapsedSec}s)
                          </p>
                        </div>
                      )}

                      {mediaStatus === 'slow' && (
                        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-12 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[1px]">
                          <div className="pointer-events-auto max-w-sm rounded-lg border border-amber-500/50 bg-slate-900/95 p-3.5 text-center shadow-lg">
                            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-amber-300">
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Demorando mais que o normal ({loadElapsedSec}s)
                            </div>
                            <p className="mt-1 text-[11px] text-slate-300">
                              {isHevcCodec(probe?.codec)
                                ? 'Codec H.265/HEVC detectado — este navegador pode não conseguir abrir o vídeo.'
                                : 'O disco pode estar ocupado ou o arquivo pode estar incompleto/incompatível.'}
                            </p>
                            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => setVideoReloadKey((k) => k + 1)}
                                className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Tentar novamente
                              </button>
                              <a
                                href={onGetDownloadUrl(selectedItem.cameraId, selectedItem.relativePath)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Baixar
                              </a>
                            </div>
                          </div>
                        </div>
                      )}

                      {mediaStatus === 'buffering' && (
                        <div className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-slate-950/85 px-2.5 py-1 text-[11px] font-medium text-amber-300 shadow">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Bufferizando...
                        </div>
                      )}

                      {mediaStatus === 'error' && (
                        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 p-4">
                          <div className="max-w-sm rounded-lg border border-red-500/50 bg-slate-900 p-4 text-center shadow-xl">
                            <AlertCircle className="mx-auto h-7 w-7 text-red-400" />
                            <p className="mt-2 text-xs font-semibold text-red-300">
                              Não foi possível reproduzir este vídeo
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                              {mediaError || 'O navegador não conseguiu carregar este arquivo.'}
                            </p>
                            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                              {selectedItem.sizeBytes > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setVideoReloadKey((k) => k + 1)}
                                  className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-500"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  Tentar novamente
                                </button>
                              )}
                              <a
                                href={onGetDownloadUrl(selectedItem.cameraId, selectedItem.relativePath)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Baixar arquivo
                              </a>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <img
                        key={`${selectedItem.id}-${videoReloadKey}`}
                        src={onGetStreamUrl(selectedItem.cameraId, selectedItem.relativePath)}
                        alt={selectedItem.fileName}
                        onLoad={() => setMediaStatus('ready')}
                        onError={() => {
                          setMediaStatus('error');
                          setMediaError('Não foi possível carregar esta imagem.');
                        }}
                        className="h-full w-full object-contain"
                      />
                      {mediaStatus === 'loading' && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70">
                          <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                          <p className="text-xs font-medium text-white">Carregando imagem...</p>
                        </div>
                      )}
                      {mediaStatus === 'error' && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-4 text-center">
                          <AlertCircle className="h-6 w-6 text-red-400" />
                          <p className="text-xs font-semibold text-red-300">
                            {mediaError || 'Não foi possível carregar esta imagem.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => setVideoReloadKey((k) => k + 1)}
                            className="mt-1 inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-500"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Tentar novamente
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedItem.isVideo ? (
                      <>
                        {mediaStatus === 'loading' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Carregando vídeo... ({loadElapsedSec}s)
                          </span>
                        )}
                        {mediaStatus === 'slow' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Carregando lentamente ({loadElapsedSec}s) — aguarde ou baixe
                          </span>
                        )}
                        {mediaStatus === 'buffering' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Bufferizando...
                          </span>
                        )}
                        {mediaStatus === 'ready' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                            <Check className="h-3 w-3" />
                            Pronto para reproduzir
                          </span>
                        )}
                        {mediaStatus === 'playing' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                            Reproduzindo
                          </span>
                        )}
                        {mediaStatus === 'error' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300">
                            <AlertCircle className="h-3 w-3" />
                            Não vai reproduzir
                          </span>
                        )}
                        {isHevcCodec(probe?.codec) &&
                          mediaStatus !== 'playing' &&
                          mediaStatus !== 'ready' &&
                          mediaStatus !== 'error' && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                              H.265/HEVC: pode não tocar no navegador
                            </span>
                          )}
                      </>
                    ) : (
                      <>
                        {mediaStatus === 'loading' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Carregando imagem...
                          </span>
                        )}
                        {mediaStatus === 'ready' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                            <Check className="h-3 w-3" />
                            Imagem carregada
                          </span>
                        )}
                        {mediaStatus === 'error' && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-800/70 dark:bg-red-950/50 dark:text-red-300">
                            <AlertCircle className="h-3 w-3" />
                            Falha ao carregar imagem
                          </span>
                        )}
                      </>
                    )}
                  </div>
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

                {selectedItem.isVideo && selectedVideoMotions.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-900/50 dark:bg-amber-950/25">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {selectedVideoMotions.length} detecção(ões) neste vídeo (clique para pular)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedVideoMotions.map(({ev, seekSeconds, timeLabel}) => {
                        const isActive = activeMotionEvent?.id === ev.id;
                        return (
                          <button
                            key={`chip-${ev.id}`}
                            type="button"
                            onClick={() => {
                              setActiveMotionEvent(ev);
                              setMotionNotice({
                                event: ev,
                                matched: true,
                                seekSeconds,
                                fileName: selectedItem.fileName,
                              });
                              applySeekNow(seekSeconds, true);
                            }}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[10px] tabular-nums transition-colors ${
                              isActive
                                ? 'border-red-500 bg-red-600 text-white'
                                : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950/60'
                            }`}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-current" />
                            {timeLabel} ({ev.intensity.toFixed(0)}%)
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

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

                    {/* Barra visual do intervalo com prévia da cena ao passar o mouse e marcadores de movimento */}
                    <div
                      onMouseMove={(e) => {
                        if (videoDuration <= 0 || !selectedItem?.isVideo) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const sec = frac * videoDuration;
                        setTrimHoverPct(frac * 100);
                        setScenePreview({
                          clientX: e.clientX,
                          anchorTopY: rect.top,
                          title: selectedItem.cameraName,
                          timeLabel: formatSeconds(sec),
                          subtitle: 'Clique para pular para este momento',
                          pendingUrl: onGetThumbnailUrl
                            ? onGetThumbnailUrl(selectedItem.cameraId, selectedItem.relativePath, sec)
                            : null,
                          instant: false,
                        });
                      }}
                      onMouseLeave={() => {
                        setTrimHoverPct(null);
                        setScenePreview(null);
                      }}
                      onClick={(e) => {
                        if (videoDuration <= 0 || !selectedItem?.isVideo) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        applySeekNow(frac * videoDuration, true);
                      }}
                      className={`relative h-3.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 ${
                        videoDuration > 0 ? 'cursor-pointer' : ''
                      }`}
                    >
                      <div
                        className="absolute top-0 bottom-0 rounded-full bg-slate-900 dark:bg-slate-100"
                        style={{left: `${trimLeftPct}%`, width: `${trimWidthPct}%`}}
                      />
                      {trimHoverPct !== null && (
                        <div
                          style={{left: `${trimHoverPct}%`}}
                          className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 -translate-x-1/2 bg-sky-500"
                        />
                      )}
                      {videoDuration > 0 &&
                        selectedVideoMotions.map(({ev, seekSeconds}) => (
                          <button
                            key={`bar-mv-${ev.id}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMotionEvent(ev);
                              applySeekNow(seekSeconds, true);
                            }}
                            title={`Pular para movimento (${ev.intensity.toFixed(1)}%)`}
                            style={{left: `${Math.max(1, Math.min(99, (seekSeconds / videoDuration) * 100))}%`}}
                            className="absolute top-0 bottom-0 z-20 w-1 -translate-x-1/2 bg-amber-500 hover:bg-amber-400"
                          />
                        ))}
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

      {/* Prévia flutuante da cena ao passar o cursor na linha do tempo */}
      {scenePreview && (() => {
        const cardW = 232;
        const cardEstH = 192;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const left = Math.max(12, Math.min(vw - cardW - 12, scenePreview.clientX - cardW / 2));
        const showBelow = scenePreview.anchorTopY - cardEstH < 12;
        const top = showBelow ? scenePreview.anchorTopY + 48 : scenePreview.anchorTopY - cardEstH;
        return (
          <div
            style={{left: `${left}px`, top: `${top}px`, width: `${cardW}px`}}
            className="pointer-events-none fixed z-50 overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950/95 shadow-2xl backdrop-blur-sm"
          >
            <div className="relative flex aspect-video items-center justify-center bg-slate-900">
              {activePreviewUrl ? (
                <>
                  <img
                    src={activePreviewUrl}
                    alt={scenePreview.title}
                    onLoad={() => setPreviewImgStatus('loaded')}
                    onError={() => setPreviewImgStatus('error')}
                    className={`h-full w-full object-cover transition-opacity duration-150 ${
                      previewImgStatus === 'loaded' ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  {previewImgStatus === 'loading' && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                    </div>
                  )}
                  {previewImgStatus === 'error' && (
                    <span className="absolute inset-0 flex items-center justify-center px-2 text-center text-[10px] text-slate-400">
                      Prévia indisponível
                    </span>
                  )}
                </>
              ) : scenePreview.pendingUrl ? (
                <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
              ) : (
                <span className="px-2 text-center text-[10px] text-slate-400">
                  Sem imagem disponível
                </span>
              )}

              <span className="absolute bottom-1.5 right-1.5 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white tabular-nums">
                {scenePreview.timeLabel}
              </span>
            </div>

            <div className="px-2.5 py-1.5">
              <p className="truncate text-[11px] font-semibold text-white">{scenePreview.title}</p>
              {scenePreview.subtitle && (
                <p className="truncate font-mono text-[10px] text-slate-300">{scenePreview.subtitle}</p>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
