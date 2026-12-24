import {
  AlertTriangle,
  Check,
  Copy,
  Eraser,
  Film,
  HardDrive,
  Plus,
  RefreshCw,
  Repeat,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import type {
  CacheCleanupResponse,
  CameraStorageUsage,
  DetectedStorageDisk,
  StorageConfig,
  StorageDisksResponse,
  StorageStatusResponse,
} from '../types/hub';

interface StorageModuleProps {
  busyIds: Record<string, boolean>;
  onFetchStatus: () => Promise<StorageStatusResponse>;
  onFetchDisks: () => Promise<StorageDisksResponse>;
  onUseDisk: (payload: {
    mountpoint: string;
    subDir?: string;
    autoAdjustQuota?: boolean;
  }) => Promise<StorageStatusResponse>;
  onMountDisk: (payload: {
    devicePath: string;
    autoAdjustQuota?: boolean;
    activate?: boolean;
  }) => Promise<StorageStatusResponse & {mountpoint?: string; persistent?: boolean}>;
  onFormatAndMountDisk: (payload: {
    devicePath: string;
    confirmDevice: string;
    label?: string;
    autoAdjustQuota?: boolean;
    activate?: boolean;
  }) => Promise<StorageStatusResponse & {mountpoint?: string; persistent?: boolean}>;
  onGrantDiskAccess: (payload: {
    mountpoint: string;
    autoAdjustQuota?: boolean;
    activate?: boolean;
  }) => Promise<StorageStatusResponse>;
  onUpdateConfig: (payload: Partial<StorageConfig>) => Promise<StorageStatusResponse>;
  onUpdateCameraStorage: (
    id: string,
    payload: {quotaGb?: number; retentionDays?: number; loopRecording?: boolean},
  ) => Promise<{disk: StorageStatusResponse['disk']}>;
  onRunCleanup: () => Promise<{
    freedBytes: number;
    deletedFiles: number;
    status: StorageStatusResponse['disk'];
  }>;
  onCleanCache?: () => Promise<CacheCleanupResponse>;
  onPurgeCameraRecordings: (id: string) => Promise<{disk: StorageStatusResponse['disk']}>;
  onViewCameraRecordings?: (cameraId: string) => void;
}

const BYTES_PER_GB = 1024 ** 3;
const BAR_COLORS = [
  'bg-slate-900 dark:bg-slate-100',
  'bg-emerald-600',
  'bg-amber-600',
  'bg-sky-600',
  'bg-rose-600',
  'bg-violet-600',
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

// Estimativa média para 1080p H.264 (~2.5 Mbps = ~26 GB por 24h contínuas)
function estimateDaysForQuota(quotaGb: number): string {
  const days = quotaGb / 26;
  if (days < 1) return `~${Math.max(1, Math.round(days * 24))} h`;
  return `~${days.toFixed(1)} d`;
}

export function StorageModule({
  busyIds,
  onFetchStatus,
  onFetchDisks,
  onUseDisk,
  onMountDisk,
  onFormatAndMountDisk,
  onGrantDiskAccess,
  onUpdateConfig,
  onUpdateCameraStorage,
  onRunCleanup,
  onCleanCache,
  onPurgeCameraRecordings,
  onViewCameraRecordings,
}: StorageModuleProps) {
  const [status, setStatus] = useState<StorageStatusResponse | null>(null);
  const [disks, setDisks] = useState<DetectedStorageDisk[]>([]);
  const [lastCacheCleanup, setLastCacheCleanup] = useState<CacheCleanupResponse | null>(null);
  const [helperReady, setHelperReady] = useState(false);
  const [setupCommand, setSetupCommand] = useState(
    'cd ~/domushub-app && sudo bash scripts/setup-disk-helper.sh',
  );
  const [scanningDisks, setScanningDisks] = useState(false);
  const [autoAdjustQuota, setAutoAdjustQuota] = useState(true);
  const [copiedDiskId, setCopiedDiskId] = useState<string | null>(null);
  const [formatTarget, setFormatTarget] = useState<DetectedStorageDisk | null>(null);
  const [formatConfirmText, setFormatConfirmText] = useState('');
  const [formatLabel, setFormatLabel] = useState('domushub');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dirDraft, setDirDraft] = useState('');
  const [totalQuotaDraft, setTotalQuotaDraft] = useState(120);
  const [segmentMinutesDraft, setSegmentMinutesDraft] = useState(15);
  const [autoCleanupDraft, setAutoCleanupDraft] = useState(true);

  const [cameraDrafts, setCameraDrafts] = useState<
    Record<string, {quotaGb: number; retentionDays: number; loopRecording: boolean}>
  >({});

  const syncDraftsFromStatus = useCallback((res: StorageStatusResponse) => {
    setStatus(res);
    setDirDraft(res.config.recordingsDir);
    setTotalQuotaDraft(res.config.totalQuotaGb);
    setSegmentMinutesDraft(res.config.segmentMinutes);
    setAutoCleanupDraft(res.config.autoCleanup);

    const nextDrafts: Record<string, {quotaGb: number; retentionDays: number; loopRecording: boolean}> =
      {};
    for (const cam of res.disk.perCamera) {
      nextDrafts[cam.cameraId] = {
        quotaGb: cam.quotaGb,
        retentionDays: cam.retentionDays,
        loopRecording: cam.loopRecording,
      };
    }
    setCameraDrafts(nextDrafts);
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await onFetchStatus();
      syncDraftsFromStatus(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao consultar armazenamento');
    } finally {
      setLoading(false);
    }
  }, [onFetchStatus, syncDraftsFromStatus]);

  const scanDisks = useCallback(async () => {
    setScanningDisks(true);
    try {
      const res = await onFetchDisks();
      setDisks(res.disks);
      setHelperReady(Boolean(res.helperReady));
      if (res.setupCommand) setSetupCommand(res.setupCommand);
    } catch {
      // ignore optional scan error if lsblk unavailable
    } finally {
      setScanningDisks(false);
    }
  }, [onFetchDisks]);

  useEffect(() => {
    void loadStatus();
    void scanDisks();
  }, [loadStatus, scanDisks]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3200);
  };

  const handleUseDisk = async (diskItem: DetectedStorageDisk) => {
    if (!diskItem.mountpoint) return;
    setLoadError(null);
    try {
      const res = await onUseDisk({
        mountpoint: diskItem.mountpoint,
        autoAdjustQuota,
      });
      syncDraftsFromStatus(res);
      await scanDisks();
      showToast(
        `Monitoramento agora gravando em "${diskItem.model}" (${res.config.recordingsDir}).`,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao ativar o disco selecionado');
    }
  };

  const handleMountDisk = async (diskItem: DetectedStorageDisk) => {
    setLoadError(null);
    try {
      const res = await onMountDisk({
        devicePath: diskItem.devicePath,
        autoAdjustQuota,
        activate: true,
      });
      syncDraftsFromStatus(res);
      await scanDisks();
      showToast(
        `Disco "${diskItem.model}" montado${res.persistent ? ' permanentemente' : ''} e já gravando em ${res.config.recordingsDir}.`,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao montar o disco');
    }
  };

  const handleOpenFormatModal = (diskItem: DetectedStorageDisk) => {
    setFormatTarget(diskItem);
    setFormatConfirmText('');
    setFormatLabel('domushub');
    setLoadError(null);
  };

  const handleConfirmFormat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formatTarget) return;
    if (formatConfirmText.trim() !== formatTarget.devicePath) return;
    const target = formatTarget;
    setLoadError(null);
    try {
      const res = await onFormatAndMountDisk({
        devicePath: target.devicePath,
        confirmDevice: formatConfirmText.trim(),
        label: formatLabel.trim() || 'domushub',
        autoAdjustQuota,
        activate: true,
      });
      setFormatTarget(null);
      setFormatConfirmText('');
      syncDraftsFromStatus(res);
      await scanDisks();
      showToast(
        `Disco "${target.model}" formatado (ext4), montado${res.persistent ? ' permanentemente' : ''} e ativo em ${res.config.recordingsDir}.`,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao formatar e montar o disco');
    }
  };

  const handleGrantAccess = async (diskItem: DetectedStorageDisk) => {
    if (!diskItem.mountpoint) return;
    setLoadError(null);
    try {
      const res = await onGrantDiskAccess({
        mountpoint: diskItem.mountpoint,
        autoAdjustQuota,
        activate: true,
      });
      syncDraftsFromStatus(res);
      await scanDisks();
      showToast(
        `Permissão liberada em "${diskItem.model}". Gravando em ${res.config.recordingsDir}.`,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao liberar permissão no disco');
    }
  };

  const handleCopyCommand = (diskId: string, cmd: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(cmd);
    }
    setCopiedDiskId(diskId);
    window.setTimeout(() => setCopiedDiskId((prev) => (prev === diskId ? null : prev)), 2000);
  };

  const handleSaveGlobalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoadError(null);
    try {
      const res = await onUpdateConfig({
        recordingsDir: dirDraft.trim(),
        totalQuotaGb: Math.max(1, Number(totalQuotaDraft) || 120),
        segmentMinutes: Math.max(1, Number(segmentMinutesDraft) || 15),
        autoCleanup: autoCleanupDraft,
      });
      syncDraftsFromStatus(res);
      showToast('Configuração de armazenamento salva.');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erro ao salvar configuração');
    }
  };

  const handleSaveCamera = async (cam: CameraStorageUsage) => {
    const draft = cameraDrafts[cam.cameraId];
    if (!draft) return;
    setLoadError(null);
    try {
      const res = await onUpdateCameraStorage(cam.cameraId, {
        quotaGb: Math.max(1, Number(draft.quotaGb) || 1),
        retentionDays: Math.max(1, Number(draft.retentionDays) || 1),
        loopRecording: draft.loopRecording,
      });
      setStatus((prev) => (prev ? {...prev, disk: res.disk} : prev));
      showToast(`Cota de "${cam.name}" atualizada (${draft.quotaGb} GB).`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erro ao atualizar câmera');
    }
  };

  const handleDistributeEqually = async () => {
    if (!status || status.disk.perCamera.length === 0) return;
    const share = Math.max(1, Math.floor((totalQuotaDraft / status.disk.perCamera.length) * 10) / 10);
    setLoadError(null);
    try {
      let lastDisk = status.disk;
      for (const cam of status.disk.perCamera) {
        const currentLoop = cameraDrafts[cam.cameraId]?.loopRecording ?? cam.loopRecording;
        const currentDays = cameraDrafts[cam.cameraId]?.retentionDays ?? cam.retentionDays;
        const res = await onUpdateCameraStorage(cam.cameraId, {
          quotaGb: share,
          retentionDays: currentDays,
          loopRecording: currentLoop,
        });
        lastDisk = res.disk;
      }
      setStatus((prev) => (prev ? {...prev, disk: lastDisk} : prev));
      setCameraDrafts((prev) => {
        const next = {...prev};
        for (const cam of status.disk.perCamera) {
          next[cam.cameraId] = {
            ...(next[cam.cameraId] ?? {retentionDays: cam.retentionDays, loopRecording: cam.loopRecording}),
            quotaGb: share,
          };
        }
        return next;
      });
      showToast(`Cota distribuída igualmente: ${share} GB por câmera.`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erro ao distribuir cotas');
    }
  };

  const handleRunCleanup = async () => {
    setLoadError(null);
    try {
      const res = await onRunCleanup();
      setStatus((prev) =>
        prev
          ? {
              config: {
                ...prev.config,
                lastCleanupAt: new Date().toISOString(),
                lastFreedBytes: res.freedBytes,
              },
              disk: res.status,
            }
          : prev,
      );
      showToast(
        `Limpeza em loop concluída: ${res.deletedFiles} arquivo(s) removido(s) (${formatBytes(res.freedBytes)}).`,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha na limpeza em loop');
    }
  };

  const handleCleanCache = async () => {
    if (!onCleanCache) return;
    setLoadError(null);
    try {
      const res = await onCleanCache();
      setLastCacheCleanup(res);
      setStatus((prev) => (prev ? {...prev, disk: res.disk} : prev));
      showToast(
        res.deletedFiles > 0
          ? `Cache limpo: ${res.deletedFiles} arquivo(s) (${formatBytes(res.freedBytes)} liberados).`
          : 'Nenhum cache ou arquivo temporário antigo encontrado.',
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erro ao limpar cache e temporários');
    }
  };

  const handlePurgeCamera = async (cam: CameraStorageUsage) => {
    setLoadError(null);
    try {
      const res = await onPurgeCameraRecordings(cam.cameraId);
      setStatus((prev) => (prev ? {...prev, disk: res.disk} : prev));
      showToast(`Gravações de "${cam.name}" apagadas.`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Falha ao apagar gravações');
    }
  };

  if (loading && !status) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {Array.from({length: 4}).map((_, i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          />
        ))}
      </div>
    );
  }

  if (!status) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
        {loadError ?? 'Não foi possível carregar o armazenamento.'}
      </div>
    );
  }

  const {disk, config} = status;
  const allocatedSum = disk.perCamera.reduce(
    (sum, c) => sum + (cameraDrafts[c.cameraId]?.quotaGb ?? c.quotaGb),
    0,
  );
  const globalQuota = Math.max(1, Number(totalQuotaDraft) || config.totalQuotaGb);
  const overAllocated = allocatedSum > globalQuota;
  const freeDiskGb = disk.freeBytes / BYTES_PER_GB;
  const quotaExceedsPhysicalDisk = disk.totalBytes > 0 && globalQuota > freeDiskGb + disk.recordingsUsedBytes / BYTES_PER_GB;
  const totalUsedPct = disk.totalBytes > 0 ? Math.min(100, (disk.diskUsedBytes / disk.totalBytes) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Armazenamento &amp; Gravação em Loop
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Controle de espaço em disco, cota global FIFO e alocação individual por câmera.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadStatus}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar Disco
          </button>
          {onCleanCache && (
            <button
              type="button"
              disabled={Boolean(busyIds['storage-clean-cache'])}
              onClick={handleCleanCache}
              title="Remove arquivos temporários antigos, cache de streams inativos, snapshots órfãos e cache do npm sem afetar gravações ou configurações"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-60 whitespace-nowrap dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
            >
              <Eraser className="h-3.5 w-3.5" />
              {busyIds['storage-clean-cache'] ? 'Limpando...' : 'Limpar Cache & Temp'}
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(busyIds['storage-cleanup'])}
            onClick={handleRunCleanup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
          >
            <Repeat className="h-3.5 w-3.5" />
            Executar Limpeza FIFO
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {loadError}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {lastCacheCleanup && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="space-y-1">
            <p className="font-medium">
              Resultado da limpeza de cache:{' '}
              <span className="font-mono tabular-nums">
                {lastCacheCleanup.deletedFiles} arquivo(s) · {formatBytes(lastCacheCleanup.freedBytes)} liberados
              </span>
            </p>
            <p className="font-mono text-[11px] opacity-85 tabular-nums">
              Temp exportações: {lastCacheCleanup.breakdown.tempExports.files} ({formatBytes(lastCacheCleanup.breakdown.tempExports.bytes)}) ·
              Streams antigos: {lastCacheCleanup.breakdown.streamsCache.files} ({formatBytes(lastCacheCleanup.breakdown.streamsCache.bytes)}) ·
              Snapshots órfãos: {lastCacheCleanup.breakdown.orphanSnapshots.files} ({formatBytes(lastCacheCleanup.breakdown.orphanSnapshots.bytes)}) ·
              Incompletos: {lastCacheCleanup.breakdown.incompleteRecordings.files} ({formatBytes(lastCacheCleanup.breakdown.incompleteRecordings.bytes)}) ·
              Cache npm: {lastCacheCleanup.breakdown.npmCache.files} ({formatBytes(lastCacheCleanup.breakdown.npmCache.bytes)})
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLastCacheCleanup(null)}
            aria-label="Fechar resumo da limpeza"
            className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* KPIs de disco e cota */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Disco Real Livre</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {formatBytes(disk.freeBytes)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            de {formatBytes(disk.totalBytes)} ({totalUsedPct.toFixed(0)}% usado)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Cota Global em Loop
          </p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {globalQuota} GB
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Limpeza {autoCleanupDraft ? 'automática (5 min)' : 'manual'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Uso das Gravações
          </p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {formatBytes(disk.recordingsUsedBytes)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            {disk.perCamera.reduce((s, c) => s + c.fileCount, 0)} arquivo(s) gravado(s)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Alocado nas Câmeras
          </p>
          <p
            className={`mt-2 font-display text-2xl font-semibold font-mono tabular-nums ${
              overAllocated
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {allocatedSum.toFixed(1)} GB
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            {overAllocated
              ? `Excede ${(allocatedSum - globalQuota).toFixed(1)} GB`
              : `${(globalQuota - allocatedSum).toFixed(1)} GB livre na cota`}
          </p>
        </div>
      </section>

      {/* Avisos de capacidade */}
      {(overAllocated || quotaExceedsPhysicalDisk) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {overAllocated
                ? `A soma das cotas individuais (${allocatedSum.toFixed(1)} GB) ultrapassa a cota global (${globalQuota} GB).`
                : `A cota global (${globalQuota} GB) é maior que o espaço livre atual no disco (${formatBytes(disk.freeBytes)}).`}
            </span>
          </div>
          {overAllocated && (
            <button
              type="button"
              onClick={handleDistributeEqually}
              className="rounded-md bg-amber-700 px-3 py-1.5 font-medium text-white hover:bg-amber-800 whitespace-nowrap"
            >
              Redistribuir igualmente
            </button>
          )}
        </div>
      )}

      {/* Discos conectados no servidor (adicionar/trocar HD ou SSD) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Discos do Servidor (Adicionar / Trocar HD ou SSD)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Plugou um novo HD/SSD ou pendrive? Clique em detectar para usá-lo nas gravações — os
              gravadores mudam automaticamente para o novo disco.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={autoAdjustQuota}
                onChange={(e) => setAutoAdjustQuota(e.target.checked)}
              />
              Ajustar cota para 85% do disco
            </label>
            <button
              type="button"
              disabled={scanningDisks}
              onClick={() => void scanDisks()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              {scanningDisks ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {scanningDisks ? 'Detectando...' : 'Detectar Novo Disco'}
            </button>
          </div>
        </div>

        {helperReady ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              Adição direta pelo navegador ativada — discos novos podem ser montados, formatados e
              salvos para religar sozinhos após reinício sem abrir SSH.
            </span>
          </div>
        ) : (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 space-y-2 dark:border-amber-900/60 dark:bg-amber-950/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
                Para montar e formatar HDs novos direto por esta tela (sem SSH toda vez), execute
                esta liberação <strong>uma única vez</strong> no servidor:
              </span>
              <button
                type="button"
                onClick={() => handleCopyCommand('helper-setup', setupCommand)}
                className="inline-flex items-center gap-1 rounded bg-amber-900/10 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-900/20 whitespace-nowrap dark:bg-amber-200/10 dark:text-amber-200"
              >
                {copiedDiskId === 'helper-setup' ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedDiskId === 'helper-setup' ? 'Copiado' : 'Copiar comando'}
              </button>
            </div>
            <code className="block overflow-x-auto rounded bg-amber-900/5 px-2.5 py-1.5 font-mono text-[11px] text-amber-950 dark:bg-black/30 dark:text-amber-100">
              {setupCommand}
            </code>
          </div>
        )}

        {disks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Nenhum disco adicional listado ainda. Clique em <strong>Detectar Novo Disco</strong>.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {disks.map((d) => {
              const usedPct =
                d.totalBytes > 0 ? Math.min(100, (d.usedBytes / d.totalBytes) * 100) : 0;
              const isActivating = Boolean(busyIds['storage-disk-use']);
              const canActivate = d.mounted && !d.readonly && !d.isCurrent;

              return (
                <div
                  key={d.id}
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                    d.isCurrent
                      ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-800/80 dark:bg-emerald-950/20'
                      : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                          <HardDrive className="h-4 w-4 shrink-0 text-slate-500" />
                          <span className="truncate">
                            {d.model}
                            {d.label ? ` (${d.label})` : ''}
                          </span>
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {d.devicePath} · {d.fstype}
                          {d.transport ? ` · ${d.transport}` : ''}
                          {d.mountpoint ? ` · ${d.mountpoint}` : ''}
                        </p>
                      </div>

                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          d.isCurrent
                            ? 'bg-emerald-600 text-white'
                            : d.mounted && !d.readonly && d.writable
                              ? 'bg-slate-900/10 text-slate-800 dark:bg-slate-100/10 dark:text-slate-200'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                        }`}
                      >
                        {d.isCurrent
                          ? 'Em uso'
                          : !d.mounted
                            ? 'Não montado'
                            : d.readonly
                              ? 'Somente leitura'
                              : !d.writable
                                ? 'Sem permissão'
                                : 'Disponível'}
                      </span>
                    </div>

                    {d.mounted ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-400">
                          <span>Livre: {formatBytes(d.freeBytes)}</span>
                          <span>Total: {formatBytes(d.totalBytes)}</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className={`h-full ${d.isCurrent ? 'bg-emerald-600' : 'bg-slate-700 dark:bg-slate-300'}`}
                            style={{width: `${usedPct}%`}}
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
                        Capacidade: {formatBytes(d.totalBytes)}
                      </p>
                    )}

                    {d.mountHint && !helperReady && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 space-y-1.5 dark:border-amber-900/60 dark:bg-amber-950/40">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                            {!d.mounted
                              ? 'Alternativa manual via SSH (ou ative a liberação única acima):'
                              : 'Para liberar permissão de gravação (SSH):'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(d.id, d.mountHint!)}
                            className="inline-flex items-center gap-1 rounded bg-amber-900/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-900/20 whitespace-nowrap dark:bg-amber-200/10 dark:text-amber-200"
                          >
                            {copiedDiskId === d.id ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedDiskId === d.id ? 'Copiado' : 'Copiar'}
                          </button>
                        </div>
                        <code className="block overflow-x-auto font-mono text-[10px] text-amber-950 dark:text-amber-100">
                          {d.mountHint}
                        </code>
                      </div>
                    )}
                  </div>

                  {canActivate && d.writable && (
                    <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                      <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        Pasta: {d.suggestedDir}
                      </span>
                      <button
                        type="button"
                        disabled={isActivating}
                        onClick={() => void handleUseDisk(d)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        {isActivating ? 'Ativando...' : 'Usar este disco'}
                      </button>
                    </div>
                  )}

                  {d.mounted && !d.readonly && !d.writable && !d.isCurrent && (
                    <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                      <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        Pasta: {d.suggestedDir}
                      </span>
                      <button
                        type="button"
                        disabled={!helperReady || Boolean(busyIds['storage-disk-grant'])}
                        onClick={() => void handleGrantAccess(d)}
                        title={
                          helperReady
                            ? 'Liberar escrita e ativar este disco'
                            : 'Execute a liberação única acima para usar este botão'
                        }
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {busyIds['storage-disk-grant'] ? 'Liberando...' : 'Liberar e Usar'}
                      </button>
                    </div>
                  )}

                  {!d.mounted && !d.readonly && (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                      {d.hasFilesystem && (
                        <button
                          type="button"
                          disabled={!helperReady || Boolean(busyIds['storage-disk-mount'])}
                          onClick={() => void handleMountDisk(d)}
                          title={
                            helperReady
                              ? 'Montar preservando arquivos e iniciar gravações'
                              : 'Execute a liberação única acima para usar este botão'
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                        >
                          {busyIds['storage-disk-mount'] ? 'Montando...' : 'Montar e Usar'}
                        </button>
                      )}
                      {d.canFormat && (
                        <button
                          type="button"
                          disabled={!helperReady || Boolean(busyIds['storage-disk-format'])}
                          onClick={() => handleOpenFormatModal(d)}
                          title={
                            helperReady
                              ? 'Formatar em ext4, montar permanentemente e ativar'
                              : 'Execute a liberação única acima para usar este botão'
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap disabled:opacity-50 ${
                            d.hasFilesystem
                              ? 'border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/70 dark:text-red-300 dark:hover:bg-red-950/40'
                              : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900'
                          }`}
                        >
                          {busyIds['storage-disk-format']
                            ? 'Formatando...'
                            : d.hasFilesystem
                              ? 'Formatar (ext4)'
                              : 'Formatar e Usar'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mapa de alocação visual */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-slate-600 dark:text-slate-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Distribuição da Cota Global ({globalQuota} GB)
            </h2>
          </div>
          <button
            type="button"
            onClick={handleDistributeEqually}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Distribuir igualmente
          </button>
        </div>

        <div className="mt-4 flex h-4 w-full overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">
          {disk.perCamera.map((cam, idx) => {
            const draftQuota = cameraDrafts[cam.cameraId]?.quotaGb ?? cam.quotaGb;
            const denom = Math.max(globalQuota, allocatedSum, 1);
            const pct = (draftQuota / denom) * 100;
            return (
              <div
                key={cam.cameraId}
                title={`${cam.name}: ${draftQuota} GB`}
                className={`h-full transition-opacity ${BAR_COLORS[idx % BAR_COLORS.length]}`}
                style={{width: `${pct}%`}}
              />
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
          {disk.perCamera.map((cam, idx) => {
            const draftQuota = cameraDrafts[cam.cameraId]?.quotaGb ?? cam.quotaGb;
            return (
              <div key={cam.cameraId} className="inline-flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-sm shrink-0 ${BAR_COLORS[idx % BAR_COLORS.length]}`}
                  aria-hidden="true"
                />
                <span>{cam.name}</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {draftQuota} GB
                </span>
              </div>
            );
          })}
          {!overAllocated && (
            <div className="inline-flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-sm bg-slate-200 dark:bg-slate-700 shrink-0"
                aria-hidden="true"
              />
              <span>Reserva livre</span>
              <span className="font-mono tabular-nums">
                {(globalQuota - allocatedSum).toFixed(1)} GB
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Configuração global */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Política Global de Gravação em Loop
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Ao atingir a cota individual da câmera, a retenção em dias ou a cota global, os
          arquivos mais antigos (FIFO) são removidos automaticamente.
        </p>

        <form onSubmit={handleSaveGlobalConfig} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Pasta das gravações no servidor
            </label>
            <input
              type="text"
              required
              value={dirDraft}
              onChange={(e) => setDirDraft(e.target.value)}
              placeholder="/mnt/hd-cameras"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Cota Global (GB)
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              required
              value={totalQuotaDraft}
              onChange={(e) => setTotalQuotaDraft(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Segmento (min)
            </label>
            <select
              value={segmentMinutesDraft}
              onChange={(e) => setSegmentMinutesDraft(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value={5}>5 min</option>
              <option value={10}>10 min</option>
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>

          <div className="flex items-end md:col-span-3 gap-3">
            <label className="inline-flex items-center gap-2 pb-2.5 text-xs font-medium text-slate-700 whitespace-nowrap dark:text-slate-300">
              <input
                type="checkbox"
                checked={autoCleanupDraft}
                onChange={(e) => setAutoCleanupDraft(e.target.checked)}
              />
              Loop automático
            </label>
            <button
              type="submit"
              disabled={Boolean(busyIds['storage-config'])}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
            >
              <Save className="h-3.5 w-3.5" />
              Salvar
            </button>
          </div>
        </form>

        <p className="mt-4 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
          Última limpeza FIFO:{' '}
          {config.lastCleanupAt
            ? `${new Date(config.lastCleanupAt).toLocaleString('pt-BR')} · ${formatBytes(config.lastFreedBytes)} liberado(s)`
            : 'ainda não executada'}
        </p>
      </section>

      {/* Cotas por câmera */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Alocação por Câmera
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Defina quantos gigabytes, dias máximos de retenção e se a sobrescrita em loop fica ativa
            em cada câmera. Estimativa baseada em fluxo 1080p (~2,5 Mbps ≈ 26 GB/dia).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              <tr>
                <th className="px-6 py-3 font-medium">Câmera</th>
                <th className="px-4 py-3 font-medium text-right">Uso Real</th>
                <th className="px-4 py-3 font-medium">Cota (GB)</th>
                <th className="px-4 py-3 font-medium">Retenção (dias)</th>
                <th className="px-4 py-3 font-medium">Loop</th>
                <th className="px-4 py-3 font-medium text-right">Estimativa</th>
                <th className="px-6 py-3 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {disk.perCamera.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Nenhuma câmera cadastrada. Adicione uma câmera em <strong>Câmeras RTSP</strong>.
                  </td>
                </tr>
              ) : (
                disk.perCamera.map((cam) => {
                  const draft = cameraDrafts[cam.cameraId] ?? {
                    quotaGb: cam.quotaGb,
                    retentionDays: cam.retentionDays,
                    loopRecording: cam.loopRecording,
                  };
                  const busy = Boolean(busyIds[`cam-storage-${cam.cameraId}`]);
                  const purging = Boolean(busyIds[`cam-purge-${cam.cameraId}`]);

                  return (
                    <tr
                      key={cam.cameraId}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-6 py-3.5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{cam.name}</p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {cam.room} · {cam.recording ? 'Gravação ativa' : 'Gravação pausada'}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <p>{formatBytes(cam.usedBytes)}</p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {cam.fileCount} arq.
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <input
                          type="number"
                          min={1}
                          max={5000}
                          step={1}
                          value={draft.quotaGb}
                          onChange={(e) =>
                            setCameraDrafts((prev) => ({
                              ...prev,
                              [cam.cameraId]: {...draft, quotaGb: Number(e.target.value)},
                            }))
                          }
                          aria-label={`Cota em GB para ${cam.name}`}
                          className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={draft.retentionDays}
                          onChange={(e) =>
                            setCameraDrafts((prev) => ({
                              ...prev,
                              [cam.cameraId]: {...draft, retentionDays: Number(e.target.value)},
                            }))
                          }
                          aria-label={`Retenção em dias para ${cam.name}`}
                          className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCameraDrafts((prev) => ({
                              ...prev,
                              [cam.cameraId]: {...draft, loopRecording: !draft.loopRecording},
                            }))
                          }
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                            draft.loopRecording
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {draft.loopRecording ? 'Ativo' : 'Pausado'}
                        </button>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {estimateDaysForQuota(draft.quotaGb)}
                      </td>
                      <td className="px-6 py-3.5">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSaveCamera(cam)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
                          >
                            <Save className="h-3 w-3" />
                            Salvar
                          </button>
                          {onViewCameraRecordings && (
                            <button
                              type="button"
                              onClick={() => onViewCameraRecordings(cam.cameraId)}
                              aria-label={`Ver gravações de ${cam.name}`}
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <Film className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={purging || cam.fileCount === 0}
                            onClick={() => handlePurgeCamera(cam)}
                            aria-label={`Apagar gravações de ${cam.name}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-red-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {formatTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="format-disk-title"
        >
          <form
            onSubmit={handleConfirmFormat}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="format-disk-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Formatar e Usar Novo Disco
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  {formatTarget.model} · <span className="font-mono">{formatTarget.devicePath}</span>{' '}
                  · {formatBytes(formatTarget.totalBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormatTarget(null)}
                aria-label="Fechar confirmação"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              <strong>Atenção:</strong> todos os dados existentes em{' '}
              <span className="font-mono font-semibold">{formatTarget.devicePath}</span> serão
              apagados permanentemente. O disco será formatado em <strong>ext4</strong> e salvo
              para montar automaticamente ao reiniciar o servidor.
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome/rótulo do disco (opcional)
                </label>
                <input
                  type="text"
                  maxLength={16}
                  value={formatLabel}
                  onChange={(e) => setFormatLabel(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                  placeholder="domushub"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Para confirmar, digite <span className="font-mono">{formatTarget.devicePath}</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  value={formatConfirmText}
                  onChange={(e) => setFormatConfirmText(e.target.value)}
                  placeholder={formatTarget.devicePath}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormatTarget(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  formatConfirmText.trim() !== formatTarget.devicePath ||
                  Boolean(busyIds['storage-disk-format'])
                }
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busyIds['storage-disk-format'] ? 'Formatando...' : 'Confirmar e Formatar (ext4)'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
