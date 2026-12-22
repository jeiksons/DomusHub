import {useCallback, useEffect, useRef, useState} from 'react';
import type {CameraScanResult, HubState, RoutineRule} from '../types/hub';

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
          throw new Error(`HTTP ${res.status}`);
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

  const addCameraDevice = useCallback(
    (payload: {
      name: string;
      room: string;
      rtspUrl: string;
      streamMode: 'snapshot' | 'hls' | 'webrtc';
      resolution: string;
      motionDetection: boolean;
      recording: boolean;
    }) => sendRest('new-camera', '/api/cameras', 'POST', payload),
    [sendRest],
  );

  const deleteCameraDevice = useCallback(
    (id: string) => sendRest(id, `/api/cameras/${id}`, 'DELETE'),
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
    deleteClimateDevice,
    sendLightingCommand,
    addLightingDevice,
    deleteLightingDevice,
    sendMediaCommand,
    updateCameraConfig,
    captureCameraSnapshot,
    addCameraDevice,
    deleteCameraDevice,
    getSuggestedSubnet,
    scanCamerasOnLan,
    createRoutine,
    updateRoutine,
    deleteRoutine,
    runRoutine,
  };
}
