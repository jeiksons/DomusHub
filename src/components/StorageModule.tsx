import {AlertTriangle, Check, Film, HardDrive, RefreshCw, Repeat, Save, Trash2} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import type {CameraStorageUsage, StorageConfig, StorageStatusResponse} from '../types/hub';

interface StorageModuleProps {
  busyIds: Record<string, boolean>;
  onFetchStatus: () => Promise<StorageStatusResponse>;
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
  onUpdateConfig,
  onUpdateCameraStorage,
  onRunCleanup,
  onPurgeCameraRecordings,
  onViewCameraRecordings,
}: StorageModuleProps) {
  const [status, setStatus] = useState<StorageStatusResponse | null>(null);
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

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3200);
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
    </div>
  );
}
