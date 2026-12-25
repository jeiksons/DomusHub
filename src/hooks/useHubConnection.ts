import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  CacheCleanupResponse,
  CameraScanResult,
  ClimateScanResponse,
  EmapCameraPin,
  HubState,
  MosaicLayout,
  MotionCategory,
  PtzAction,
  PtzPreset,
  RecordingProbeResponse,
  RecordingsListResponse,
  RoutineRule,
  SmartThingsDeviceDetails,
  SmartThingsDevicesResponse,
  SmartThingsStatusResponse,
  StorageConfig,
  StorageDisksResponse,
  StorageStatusResponse,
} from '../types/hub';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

interface WsPacket {
  type: string;
  data?: {
    state?: HubState;
  };
}

export function useHubConnection(customBaseUrl: string) {
  const [state, setState] = useState<HubState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<ConnectionStatus>('connecting');
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const normalizedHttpBase = customBaseUrl.trim().replace(/\/+$/, '');

  const buildHttpUrl = useCallback(
    (path: string) => (normalizedHttpBase ? `${normalizedHttpBase}${path}` : path),
    [normalizedHttpBase],
  );

  const buildWsUrl = useCallback(() => {
    if (normalizedHttpBase) {
      return `${normalizedHttpBase.replace(/^http/, 'ws')}/ws`;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }, [normalizedHttpBase]);

  const getLiveWsUrl = useCallback(() => {
    if (normalizedHttpBase) {
      return `${normalizedHttpBase.replace(/^http/, 'ws')}/ws/live`;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/live`;
  }, [normalizedHttpBase]);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch(buildHttpUrl('/api/state'));
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as HubState;
      setState(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao conectar ao servidor central');
    } finally {
      setLoading(false);
    }
  }, [buildHttpUrl]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchState();

    const connectWs = () => {
      if (cancelled) return;
      setWsStatus('connecting');
      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setWsStatus('connected');
        setError(null);
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(event.data) as WsPacket;
          if ((msg.type === 'state:init' || msg.type === 'state:updated') && msg.data?.state) {
            setState(msg.data.state);
            setLoading(false);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsStatus('disconnected');
        reconnectTimerRef.current = window.setTimeout(connectWs, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [buildWsUrl, fetchState]);

  const setBusy = (id: string, value: boolean) => {
    setBusyIds((prev) => ({...prev, [id]: value}));
  };

  const sendRest = useCallback(
    async (busyKey: string, path: string, method: string, body?: unknown) => {
      setBusy(busyKey, true);
      try {
        const res = await fetch(buildHttpUrl(path), {
          method,
          headers: body !== undefined ? {'Content-Type': 'application/json'} : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          let msg = '';
          try {
            const parsed = JSON.parse(text) as {error?: string; message?: string};
            msg = parsed.error || parsed.message || '';
          } catch {
            // ignore non-JSON body
          }
          throw new Error(msg || `HTTP ${res.status}`);
        }
        return await res.json();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao enviar comando');
        throw err;
      } finally {
        setBusy(busyKey, false);
      }
    },
    [buildHttpUrl],
  );

  const sendClimateCommand = useCallback(
    (id: string, payload: Record<string, unknown>) =>
      sendRest(id, `/api/climate/${id}/command`, 'POST', payload),
    [sendRest],
  );

  const addClimateDevice = useCallback(
    (payload: {
      name: string;
      room: string;
      protocol: 'SmartThings API' | 'Tuya LAN' | 'Broadlink IR';
      endpoint: string;
    }) => sendRest('new-climate', '/api/climate', 'POST', payload),
    [sendRest],
  );

  const deleteClimateDevice = useCallback(
    (id: string) => sendRest(id, `/api/climate/${id}`, 'DELETE'),
    [sendRest],
  );

  const updateClimateDevice = useCallback(
    (id: string, payload: {name?: string; room?: string}) =>
      sendRest(id, `/api/climate/${id}`, 'PATCH', payload),
    [sendRest],
  );

  const getClimateSuggestedSubnet = useCallback(async (): Promise<string> => {
    try {
      const res = await fetch(buildHttpUrl('/api/climate/subnet'));
      if (!res.ok) return '192.168.0';
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return '192.168.0';
      const data = (await res.json()) as {subnet?: string};
      if (!data.subnet || data.subnet.startsWith('169.254.')) return '192.168.0';
      return data.subnet;
    } catch {
      return '192.168.0';
    }
  }, [buildHttpUrl]);

  const scanClimateOnLan = useCallback(
    async (subnet?: string): Promise<ClimateScanResponse> => {
      let res: Response;
      try {
        res = await fetch(buildHttpUrl('/api/climate/scan'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(subnet ? {subnet} : {}),
        });
      } catch {
        throw new Error(
          'Não foi possível conectar ao servidor do DomusHub para iniciar a busca. Verifique se o serviço está ativo.',
        );
      }

      const rawText = await res.text().catch(() => '');
      let parsed: Partial<ClimateScanResponse> & {error?: string; message?: string} | null = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as Partial<ClimateScanResponse> & {
            error?: string;
            message?: string;
          };
        } catch {
          parsed = null;
        }
      }

      if (!res.ok) {
        if (parsed?.error || parsed?.message) {
          throw new Error(parsed.error || parsed.message);
        }
        if (res.status === 404) {
          throw new Error(
            'A rota de busca de ar-condicionados (/api/climate/scan) não existe neste servidor ainda. Atualize o código e reinicie o serviço.',
          );
        }
        throw new Error(`Erro HTTP ${res.status} ao escanear a rede.`);
      }

      if (!parsed || !Array.isArray(parsed.found) || !parsed.subnet) {
        throw new Error(
          'Resposta inválida do servidor ao buscar ar-condicionados. Verifique se o DomusHub está atualizado e reiniciado.',
        );
      }

      return parsed as ClimateScanResponse;
    },
    [buildHttpUrl],
  );

  const getSmartThingsStatus = useCallback(async (): Promise<SmartThingsStatusResponse> => {
    try {
      const res = await fetch(buildHttpUrl('/api/climate/smartthings/status'));
      if (!res.ok) return {configured: false};
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return {configured: false};
      const data = (await res.json()) as SmartThingsStatusResponse;
      return {
        configured: Boolean(data.configured),
        envPath: data.envPath,
        source: data.source,
      };
    } catch {
      return {configured: false};
    }
  }, [buildHttpUrl]);

  const fetchSmartThingsDevices = useCallback(
    async (showAll = false): Promise<SmartThingsDevicesResponse> => {
      let res: Response;
      const qs = showAll ? '?all=1' : '';
      try {
        res = await fetch(buildHttpUrl(`/api/climate/smartthings/devices${qs}`));
      } catch {
        throw new Error(
          'Não foi possível conectar ao servidor DomusHub para consultar o SmartThings.',
        );
      }
      const text = await res.text().catch(() => '');
      let parsed: (Partial<SmartThingsDevicesResponse> & {error?: string}) | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as Partial<SmartThingsDevicesResponse> & {error?: string};
        } catch {
          parsed = null;
        }
      }
      if (!res.ok) {
        if (parsed?.error) throw new Error(parsed.error);
        if (res.status === 404) {
          throw new Error(
            'Rota SmartThings não encontrada neste servidor. Atualize e reinicie o DomusHub.',
          );
        }
        throw new Error(`Erro HTTP ${res.status} ao consultar o SmartThings.`);
      }
      if (!parsed || !Array.isArray(parsed.devices)) {
        throw new Error('Resposta inválida ao listar aparelhos do SmartThings.');
      }
      return parsed as SmartThingsDevicesResponse;
    },
    [buildHttpUrl],
  );

  const syncSmartThingsDevices = useCallback(async (): Promise<{synced: number; total: number}> => {
    const res = await fetch(buildHttpUrl('/api/climate/smartthings/sync'), {method: 'POST'});
    const text = await res.text().catch(() => '');
    let parsed: {synced?: number; total?: number; error?: string} | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as {synced?: number; total?: number; error?: string};
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      throw new Error(parsed?.error || `Erro HTTP ${res.status} ao sincronizar SmartThings.`);
    }
    return {synced: parsed?.synced ?? 0, total: parsed?.total ?? 0};
  }, [buildHttpUrl]);

  const fetchSmartThingsDetails = useCallback(
    async (deviceId: string): Promise<SmartThingsDeviceDetails> => {
      const res = await fetch(
        buildHttpUrl(`/api/climate/smartthings/devices/${encodeURIComponent(deviceId)}/details`),
      );
      const text = await res.text().catch(() => '');
      let parsed: (SmartThingsDeviceDetails & {error?: string}) | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as SmartThingsDeviceDetails & {error?: string};
        } catch {
          parsed = null;
        }
      }
      if (!res.ok) {
        throw new Error(
          parsed?.error || `Erro HTTP ${res.status} ao carregar detalhes do SmartThings.`,
        );
      }
      if (!parsed || !parsed.deviceId) {
        throw new Error('Resposta inválida ao carregar detalhes do SmartThings.');
      }
      return parsed;
    },
    [buildHttpUrl],
  );

  const sendLightingCommand = useCallback(
    (id: string, payload: Record<string, unknown>) =>
      sendRest(id, `/api/lighting/${id}/command`, 'POST', payload),
    [sendRest],
  );

  const addLightingDevice = useCallback(
    (payload: {
      name: string;
      room: string;
      kind: 'light' | 'outlet';
      protocol: 'Tuya LAN' | 'MQTT' | 'Tasmota' | 'ESP32';
      endpoint: string;
      dimmable?: boolean;
    }) => sendRest('new-lighting', '/api/lighting', 'POST', payload),
    [sendRest],
  );

  const deleteLightingDevice = useCallback(
    (id: string) => sendRest(id, `/api/lighting/${id}`, 'DELETE'),
    [sendRest],
  );

  const sendMediaCommand = useCallback(
    (id: string, payload: Record<string, unknown>) =>
      sendRest(id, `/api/media/${id}/command`, 'POST', payload),
    [sendRest],
  );

  const updateCameraConfig = useCallback(
    (id: string, payload: Record<string, unknown>) =>
      sendRest(id, `/api/cameras/${id}/config`, 'POST', payload),
    [sendRest],
  );

  const captureCameraSnapshot = useCallback(
    (id: string) => sendRest(id, `/api/cameras/${id}/snapshot`, 'POST'),
    [sendRest],
  );

  const getCameraLiveStreamUrl = useCallback(
    (id: string, cacheBust?: number) =>
      buildHttpUrl(`/api/cameras/${id}/live.mjpeg${cacheBust ? `?r=${cacheBust}` : ''}`),
    [buildHttpUrl],
  );

  const getCameraLiveFrameUrl = useCallback(
    (id: string, timestamp: number, sinceFrame?: number) => {
      const sinceParam =
        typeof sinceFrame === 'number' && sinceFrame > 0 ? `&since=${sinceFrame}` : '';
      return buildHttpUrl(`/api/cameras/${id}/live.jpg?t=${timestamp}${sinceParam}`);
    },
    [buildHttpUrl],
  );

  const getCameraStreamStatus = useCallback(
    async (
      id: string,
    ): Promise<{
      active: boolean;
      frameCount: number;
      hasFrame: boolean;
      lastFrameAt: string | null;
      clients: number;
      transport: 'tcp' | 'udp';
      lastError: string | null;
    } | null> => {
      try {
        const res = await fetch(buildHttpUrl(`/api/cameras/${id}/stream-status`));
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    },
    [buildHttpUrl],
  );

  const addCameraDevice = useCallback(
    (payload: {
      name: string;
      room: string;
      rtspUrl: string;
      streamMode: 'snapshot' | 'hls' | 'webrtc';
      resolution: string;
      motionDetection: boolean;
      recording: boolean;
      quotaGb?: number;
      retentionDays?: number;
      loopRecording?: boolean;
    }) => sendRest('new-camera', '/api/cameras', 'POST', payload),
    [sendRest],
  );

  const deleteCameraDevice = useCallback(
    (id: string) => sendRest(id, `/api/cameras/${id}`, 'DELETE'),
    [sendRest],
  );

  const deleteMotionEvent = useCallback(
    (id: string) => sendRest(`motion-del-${id}`, `/api/motion/events/${encodeURIComponent(id)}`, 'DELETE'),
    [sendRest],
  );

  const clearMotionEvents = useCallback(
    (cameraId?: string) => {
      const qs = cameraId ? `?cameraId=${encodeURIComponent(cameraId)}` : '';
      return sendRest('motion-clear', `/api/motion/events${qs}`, 'DELETE');
    },
    [sendRest],
  );

  const getMotionSnapshotUrl = useCallback(
    (path: string) => buildHttpUrl(path),
    [buildHttpUrl],
  );

  const classifyPendingMotionEvents = useCallback(
    (force = false) =>
      sendRest('motion-classify', '/api/motion/classify-pending', 'POST', {force}),
    [sendRest],
  );

  const updateMotionEventCategory = useCallback(
    (eventId: string, category: MotionCategory) =>
      sendRest(
        `motion-cat-${eventId}`,
        `/api/motion/events/${encodeURIComponent(eventId)}/category`,
        'PATCH',
        {category},
      ),
    [sendRest],
  );

  const fetchMotionClassifyStatus = useCallback(async () => {
    const res = await fetch(buildHttpUrl('/api/motion/classify/status'));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as {
      running: boolean;
      queued: number;
      processed: number;
      total: number;
      pendingCount: number;
      modelReady: boolean;
      modelError: string | null;
    };
  }, [buildHttpUrl]);

  const batchRecordCameras = useCallback(
    (recording: boolean) =>
      sendRest('batch-record', '/api/cameras/batch-record', 'POST', {recording}),
    [sendRest],
  );

  const switchCameraQuality = useCallback(
    (id: string, profile: 'main' | 'sub') =>
      sendRest(`quality-${id}`, `/api/cameras/${id}/quality`, 'POST', {profile}),
    [sendRest],
  );

  const sendCameraPtz = useCallback(
    async (
      id: string,
      payload: {action: PtzAction; speed?: number; presetId?: number; presetName?: string},
    ): Promise<{ok?: boolean; error?: string; presets?: PtzPreset[]}> => {
      const res = await fetch(buildHttpUrl(`/api/cameras/${id}/ptz`), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        presets?: PtzPreset[];
      };
      if (!res.ok) {
        return {ok: false, error: data.error ?? `HTTP ${res.status}`, presets: data.presets};
      }
      return data;
    },
    [buildHttpUrl],
  );

  const createMosaicPlan = useCallback(
    (payload: {
      name: string;
      layout: MosaicLayout;
      slots: Array<string | null>;
      tourEnabled?: boolean;
    }) => sendRest('new-mosaic', '/api/mosaics', 'POST', payload),
    [sendRest],
  );

  const updateMosaicPlan = useCallback(
    (
      id: string,
      payload: {
        name?: string;
        layout?: MosaicLayout;
        slots?: Array<string | null>;
        tourEnabled?: boolean;
      },
    ) => sendRest(`mosaic-${id}`, `/api/mosaics/${id}`, 'PATCH', payload),
    [sendRest],
  );

  const deleteMosaicPlan = useCallback(
    (id: string) => sendRest(`mosaic-${id}`, `/api/mosaics/${id}`, 'DELETE'),
    [sendRest],
  );

  const createEmap = useCallback(
    (name: string) => sendRest('new-emap', '/api/emaps', 'POST', {name}),
    [sendRest],
  );

  const updateEmap = useCallback(
    (id: string, payload: {name?: string; pins?: EmapCameraPin[]}) =>
      sendRest(`emap-${id}`, `/api/emaps/${id}`, 'PATCH', payload),
    [sendRest],
  );

  const deleteEmap = useCallback(
    (id: string) => sendRest(`emap-${id}`, `/api/emaps/${id}`, 'DELETE'),
    [sendRest],
  );

  const uploadEmapImage = useCallback(
    (id: string, dataUrl: string) =>
      sendRest(`emap-img-${id}`, `/api/emaps/${id}/image`, 'POST', {dataUrl}),
    [sendRest],
  );

  const deleteEmapImage = useCallback(
    (id: string) => sendRest(`emap-img-${id}`, `/api/emaps/${id}/image`, 'DELETE'),
    [sendRest],
  );

  const getSuggestedSubnet = useCallback(async (): Promise<string> => {
    const res = await fetch(buildHttpUrl('/api/cameras/subnet'));
    if (!res.ok) return '192.168.0';
    const data = (await res.json()) as {subnet?: string};
    return data.subnet ?? '192.168.0';
  }, [buildHttpUrl]);

  const scanCamerasOnLan = useCallback(
    (subnet?: string): Promise<CameraScanResult> =>
      sendRest('scan-cameras', '/api/cameras/scan', 'POST', subnet ? {subnet} : {}),
    [sendRest],
  );

  const fetchStorageStatus = useCallback(async (): Promise<StorageStatusResponse> => {
    const res = await fetch(buildHttpUrl('/api/storage/status'));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as StorageStatusResponse;
  }, [buildHttpUrl]);

  const fetchAvailableDisks = useCallback(async (): Promise<StorageDisksResponse> => {
    const res = await fetch(buildHttpUrl('/api/storage/disks'));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as StorageDisksResponse;
  }, [buildHttpUrl]);

  const activateStorageDisk = useCallback(
    async (payload: {
      mountpoint: string;
      subDir?: string;
      autoAdjustQuota?: boolean;
    }): Promise<StorageStatusResponse> => {
      setBusy('storage-disk-use', true);
      try {
        const res = await fetch(buildHttpUrl('/api/storage/disks/use'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as StorageStatusResponse & {error?: string};
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } finally {
        setBusy('storage-disk-use', false);
      }
    },
    [buildHttpUrl],
  );

  const mountStorageDisk = useCallback(
    async (payload: {
      devicePath: string;
      autoAdjustQuota?: boolean;
      activate?: boolean;
    }): Promise<StorageStatusResponse & {mountpoint?: string; persistent?: boolean}> => {
      setBusy('storage-disk-mount', true);
      try {
        let res: Response;
        try {
          res = await fetch(buildHttpUrl('/api/storage/disks/mount'), {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
          });
        } catch {
          throw new Error(
            'Não foi possível completar a requisição (o servidor pode ter reiniciado ou a montagem demorou). Clique em "Detectar Novo Disco" para conferir o status.',
          );
        }
        const data = (await res.json().catch(() => ({}))) as StorageStatusResponse & {
          error?: string;
          mountpoint?: string;
          persistent?: boolean;
        };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } finally {
        setBusy('storage-disk-mount', false);
      }
    },
    [buildHttpUrl],
  );

  const formatAndMountStorageDisk = useCallback(
    async (payload: {
      devicePath: string;
      confirmDevice: string;
      label?: string;
      autoAdjustQuota?: boolean;
      activate?: boolean;
    }): Promise<StorageStatusResponse & {mountpoint?: string; persistent?: boolean}> => {
      setBusy('storage-disk-format', true);
      try {
        let res: Response;
        try {
          res = await fetch(buildHttpUrl('/api/storage/disks/format-mount'), {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
          });
        } catch {
          throw new Error(
            'A conexão caiu durante a formatação. Aguarde alguns segundos e clique em "Detectar Novo Disco" para conferir o status.',
          );
        }
        const data = (await res.json().catch(() => ({}))) as StorageStatusResponse & {
          error?: string;
          mountpoint?: string;
          persistent?: boolean;
        };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } finally {
        setBusy('storage-disk-format', false);
      }
    },
    [buildHttpUrl],
  );

  const grantStorageDiskAccess = useCallback(
    async (payload: {
      mountpoint: string;
      autoAdjustQuota?: boolean;
      activate?: boolean;
    }): Promise<StorageStatusResponse> => {
      setBusy('storage-disk-grant', true);
      try {
        let res: Response;
        try {
          res = await fetch(buildHttpUrl('/api/storage/disks/grant-access'), {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
          });
        } catch {
          throw new Error(
            'Sem resposta do servidor ao liberar permissão. Aguarde alguns segundos e clique em "Detectar Novo Disco".',
          );
        }
        const data = (await res.json().catch(() => ({}))) as StorageStatusResponse & {error?: string};
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } finally {
        setBusy('storage-disk-grant', false);
      }
    },
    [buildHttpUrl],
  );

  const updateStorageConfig = useCallback(
    (payload: Partial<StorageConfig>): Promise<StorageStatusResponse> =>
      sendRest('storage-config', '/api/storage/config', 'PATCH', payload),
    [sendRest],
  );

  const updateCameraStorage = useCallback(
    (
      id: string,
      payload: {quotaGb?: number; retentionDays?: number; loopRecording?: boolean},
    ) => sendRest(`cam-storage-${id}`, `/api/cameras/${id}/storage`, 'PATCH', payload),
    [sendRest],
  );

  const runStorageCleanup = useCallback(
    () => sendRest('storage-cleanup', '/api/storage/cleanup', 'POST'),
    [sendRest],
  );

  const cleanStorageCache = useCallback(
    (): Promise<CacheCleanupResponse> =>
      sendRest('storage-clean-cache', '/api/storage/clean-cache', 'POST'),
    [sendRest],
  );

  const purgeCameraRecordings = useCallback(
    (id: string) => sendRest(`cam-purge-${id}`, `/api/cameras/${id}/recordings`, 'DELETE'),
    [sendRest],
  );

  const fetchRecordings = useCallback(
    async (filters?: {
      cameraId?: string;
      date?: string;
      type?: string;
      search?: string;
    }): Promise<RecordingsListResponse> => {
      const params = new URLSearchParams();
      if (filters?.cameraId && filters.cameraId !== 'all') params.set('cameraId', filters.cameraId);
      if (filters?.date && filters.date !== 'all') params.set('date', filters.date);
      if (filters?.type && filters.type !== 'all') params.set('type', filters.type);
      if (filters?.search?.trim()) params.set('search', filters.search.trim());
      const qs = params.toString();
      const res = await fetch(buildHttpUrl(`/api/recordings${qs ? `?${qs}` : ''}`));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as RecordingsListResponse;
    },
    [buildHttpUrl],
  );

  const probeRecording = useCallback(
    async (cameraId: string, relPath: string): Promise<RecordingProbeResponse> => {
      const params = new URLSearchParams({cameraId, path: relPath});
      const res = await fetch(buildHttpUrl(`/api/recordings/probe?${params.toString()}`));
      if (!res.ok) return {durationSeconds: null, width: null, height: null, codec: null};
      return (await res.json()) as RecordingProbeResponse;
    },
    [buildHttpUrl],
  );

  const getRecordingStreamUrl = useCallback(
    (cameraId: string, relPath: string): string => {
      const params = new URLSearchParams({cameraId, path: relPath});
      return buildHttpUrl(`/api/recordings/stream?${params.toString()}`);
    },
    [buildHttpUrl],
  );

  const getRecordingThumbnailUrl = useCallback(
    (cameraId: string, relPath: string, seconds: number): string => {
      const bucket = Math.max(0, Math.floor(seconds / 2) * 2);
      const params = new URLSearchParams({cameraId, path: relPath, seconds: String(bucket)});
      return buildHttpUrl(`/api/recordings/thumbnail?${params.toString()}`);
    },
    [buildHttpUrl],
  );

  const getRecordingDownloadUrl = useCallback(
    (cameraId: string, relPath: string): string => {
      const params = new URLSearchParams({cameraId, path: relPath});
      return buildHttpUrl(`/api/recordings/download?${params.toString()}`);
    },
    [buildHttpUrl],
  );

  const deleteRecordingFile = useCallback(
    async (cameraId: string, relPath: string) => {
      const params = new URLSearchParams({cameraId, path: relPath});
      return sendRest(`rec-del-${cameraId}-${relPath}`, `/api/recordings/file?${params.toString()}`, 'DELETE');
    },
    [sendRest],
  );

  const triggerBlobDownload = async (res: Response, fallbackName: string): Promise<string> => {
    if (!res.ok) {
      let message = `Erro HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as {error?: string};
        if (errJson.error) message = errJson.error;
      } catch {
        // ignore non-json error body
      }
      throw new Error(message);
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const filename = match?.[1] ?? fallbackName;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  };

  const downloadRecordingClip = useCallback(
    async (payload: {
      cameraId: string;
      path: string;
      startSeconds: number;
      endSeconds: number;
    }): Promise<string> => {
      setBusy('rec-clip', true);
      try {
        const res = await fetch(buildHttpUrl('/api/recordings/clip'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        });
        return await triggerBlobDownload(res, `${payload.cameraId}_trecho.mp4`);
      } finally {
        setBusy('rec-clip', false);
      }
    },
    [buildHttpUrl],
  );

  const exportRecordingRange = useCallback(
    async (payload: {
      cameraId: string;
      date: string;
      startTime: string;
      endTime: string;
    }): Promise<string> => {
      setBusy('rec-export-range', true);
      try {
        const res = await fetch(buildHttpUrl('/api/recordings/export-range'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        });
        return await triggerBlobDownload(
          res,
          `${payload.cameraId}_${payload.date}_${payload.startTime.replace(':', 'h')}-${payload.endTime.replace(':', 'h')}.mp4`,
        );
      } finally {
        setBusy('rec-export-range', false);
      }
    },
    [buildHttpUrl],
  );

  const createRoutine = useCallback(
    (payload: Omit<RoutineRule, 'id' | 'lastRunAt' | 'runCount'>) =>
      sendRest('new-routine', '/api/routines', 'POST', payload),
    [sendRest],
  );

  const updateRoutine = useCallback(
    (id: string, payload: Partial<RoutineRule>) =>
      sendRest(id, `/api/routines/${id}`, 'PATCH', payload),
    [sendRest],
  );

  const deleteRoutine = useCallback(
    (id: string) => sendRest(id, `/api/routines/${id}`, 'DELETE'),
    [sendRest],
  );

  const runRoutine = useCallback(
    (id: string) => sendRest(id, `/api/routines/${id}/run`, 'POST'),
    [sendRest],
  );

  return {
    state,
    loading,
    error,
    wsStatus,
    busyIds,
    refreshState: fetchState,
    sendClimateCommand,
    addClimateDevice,
    updateClimateDevice,
    deleteClimateDevice,
    getClimateSuggestedSubnet,
    scanClimateOnLan,
    getSmartThingsStatus,
    fetchSmartThingsDevices,
    fetchSmartThingsDetails,
    syncSmartThingsDevices,
    sendLightingCommand,
    addLightingDevice,
    deleteLightingDevice,
    sendMediaCommand,
    updateCameraConfig,
    captureCameraSnapshot,
    getCameraLiveStreamUrl,
    getCameraLiveFrameUrl,
    getLiveWsUrl,
    getCameraStreamStatus,
    addCameraDevice,
    deleteCameraDevice,
    deleteMotionEvent,
    clearMotionEvents,
    getMotionSnapshotUrl,
    classifyPendingMotionEvents,
    updateMotionEventCategory,
    fetchMotionClassifyStatus,
    batchRecordCameras,
    switchCameraQuality,
    sendCameraPtz,
    createMosaicPlan,
    updateMosaicPlan,
    deleteMosaicPlan,
    createEmap,
    updateEmap,
    deleteEmap,
    uploadEmapImage,
    deleteEmapImage,
    getSuggestedSubnet,
    scanCamerasOnLan,
    fetchStorageStatus,
    fetchAvailableDisks,
    activateStorageDisk,
    mountStorageDisk,
    formatAndMountStorageDisk,
    grantStorageDiskAccess,
    updateStorageConfig,
    updateCameraStorage,
    runStorageCleanup,
    cleanStorageCache,
    purgeCameraRecordings,
    fetchRecordings,
    probeRecording,
    getRecordingStreamUrl,
    getRecordingThumbnailUrl,
    getRecordingDownloadUrl,
    deleteRecordingFile,
    downloadRecordingClip,
    exportRecordingRange,
    createRoutine,
    updateRoutine,
    deleteRoutine,
    runRoutine,
  };
}
