import {
  ArrowRight,
  Camera,
  Lightbulb,
  Play,
  Power,
  ShieldAlert,
  Thermometer,
  Tv,
  Workflow,
} from 'lucide-react';
import {MOTION_CATEGORY_META, isMotionCategory} from '../lib/motionCategories';
import type {HubState, MotionEvent, NavSection} from '../types/hub';

interface OverviewModuleProps {
  state: HubState;
  onNavigate: (section: NavSection) => void;
  onRunRoutine: (id: string) => void;
  onToggleLight: (id: string, power: boolean) => void;
  onToggleClimate: (id: string, power: boolean) => void;
  onGetMotionSnapshotUrl?: (path: string) => string;
  onOpenMotionEvents?: () => void;
  onOpenMotionInTimeline?: (event: MotionEvent) => void;
}

export function OverviewModule({
  state,
  onNavigate,
  onRunRoutine,
  onToggleLight,
  onToggleClimate,
  onGetMotionSnapshotUrl,
  onOpenMotionEvents,
  onOpenMotionInTimeline,
}: OverviewModuleProps) {
  const motionEvents = state.motionEvents ?? [];
  const nowMs = Date.now();
  const activeLights = state.lighting.filter((d) => d.kind === 'light' && d.power).length;
  const totalLights = state.lighting.filter((d) => d.kind === 'light').length;
  const activeAc = state.climate.filter((d) => d.power).length;
  const totalWatts = state.lighting
    .filter((d) => d.kind === 'outlet')
    .reduce((acc, d) => acc + (d.powerWatts ?? 0), 0);
  const activeRoutines = state.routines.filter((r) => r.enabled).length;
  const onlineCameras = state.cameras.filter((c) => c.online).length;
  const recordingOkCameras = state.cameras.filter(
    (c) => c.recording && (c.recordingHealth === 'recording' || (!c.recordingHealth && c.online)),
  ).length;
  const recordingIssueCameras = state.cameras.filter(
    (c) => c.recording && (c.recordingHealth === 'stalled' || c.recordingHealth === 'error'),
  ).length;

  const moduleCards: Array<{
    id: NavSection;
    title: string;
    protocols: string;
    summary: string;
    icon: typeof Thermometer;
  }> = [
    {
      id: 'climate',
      title: 'Módulo Clima',
      protocols: 'SmartThings API · Tuya LAN · Broadlink IR',
      summary: `${activeAc} de ${state.climate.length} aparelhos ligados`,
      icon: Thermometer,
    },
    {
      id: 'lighting',
      title: 'Iluminação e Tomadas',
      protocols: 'Tuya LAN · MQTT · Tasmota · ESP32',
      summary: `${activeLights}/${totalLights} luzes · ${totalWatts.toFixed(1)} W em tomadas`,
      icon: Lightbulb,
    },
    {
      id: 'media',
      title: 'Mídia & TV',
      protocols: 'ADB Android TV · LG WebOS · Broadlink IR',
      summary: `${state.media.filter((m) => m.power).length} de ${state.media.length} telas ativas`,
      icon: Tv,
    },
    {
      id: 'cameras',
      title: 'Câmeras',
      protocols: 'RTSP · HLS · WebRTC · Snapshots',
      summary: `${state.cameras.length} fluxos configurados em tempo real`,
      icon: Camera,
    },
    {
      id: 'routines',
      title: 'Motor de Rotinas',
      protocols: 'APScheduler · Regras em JSON local',
      summary: `${activeRoutines} rotinas ativas em rules.json`,
      icon: Workflow,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Arquitetura e Controle Central
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Comunicação bidirecional via HTTP REST e WebSocket com persistência local em JSON.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
          {state.climate.length + state.lighting.length + state.media.length + state.cameras.length}{' '}
          dispositivos monitorados
        </div>
      </div>

      {/* Resumo de métricas em grade única sem aninhamento */}
      <section aria-label="Resumo operacional" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Climatização</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {activeAc}/{state.climate.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Média ambiente{' '}
            <span className="font-mono tabular-nums">
              {(
                state.climate.reduce((sum, c) => sum + c.ambientTemp, 0) /
                Math.max(1, state.climate.length)
              ).toFixed(1)}
              °C
            </span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Consumo Tomadas</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 font-mono tabular-nums dark:text-slate-100">
            {totalWatts.toFixed(1)} W
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {activeLights} de {totalLights} luminárias acesas
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Câmeras RTSP</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {onlineCameras}/{state.cameras.length}
          </p>
          <p
            className={`mt-1 text-xs ${
              recordingIssueCameras > 0
                ? 'font-medium text-amber-600 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {recordingIssueCameras > 0
              ? `${recordingIssueCameras} com falha na gravação`
              : `${recordingOkCameras} gravando normalmente`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Motor de Rotinas</p>
          <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {activeRoutines} ativas
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {state.routines.reduce((sum, r) => sum + r.runCount, 0)} execuções registradas
          </p>
        </div>
      </section>

      {/* Status em tempo real das câmeras (online + gravação) */}
      <section
        aria-label="Status das Câmeras"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Camera className="h-4 w-4 text-slate-700 dark:text-slate-300" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Status das Câmeras
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {onlineCameras}/{state.cameras.length} online · {recordingOkCameras} gravando
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('cameras')}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Abrir câmeras
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {state.cameras.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhuma câmera cadastrada ainda. Clique em{' '}
            <button
              type="button"
              onClick={() => onNavigate('cameras')}
              className="font-medium text-slate-900 underline dark:text-slate-100"
            >
              Abrir câmeras
            </button>{' '}
            para adicionar.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                <tr>
                  <th className="px-6 py-2.5 font-medium">Câmera</th>
                  <th className="px-4 py-2.5 font-medium">Conexão</th>
                  <th className="px-4 py-2.5 font-medium">Gravação</th>
                  <th className="px-4 py-2.5 font-medium">Movimento</th>
                  <th className="px-6 py-2.5 font-medium text-right">Último registro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {state.cameras.map((cam) => {
                  const health =
                    cam.recordingHealth ??
                    (cam.recording ? (cam.online ? 'recording' : 'error') : 'paused');
                  const lastMotionMs = cam.lastMotionAt ? new Date(cam.lastMotionAt).getTime() : 0;
                  const recentMotion = lastMotionMs > 0 && nowMs - lastMotionMs < 30000;

                  const recBadgeClass =
                    health === 'recording'
                      ? 'bg-emerald-600 text-white'
                      : health === 'starting'
                        ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
                        : health === 'paused'
                          ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300';

                  const recLabel =
                    health === 'recording'
                      ? 'Gravando normalmente'
                      : health === 'starting'
                        ? 'Iniciando...'
                        : health === 'paused'
                          ? 'Pausada'
                          : health === 'stalled'
                            ? 'Travada / reconectando'
                            : 'Com falha';

                  return (
                    <tr
                      key={cam.id}
                      onClick={() => onNavigate('cameras')}
                      className="cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-6 py-3">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {cam.name}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {cam.room} · {cam.resolution}
                        </p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              cam.online ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                            aria-hidden="true"
                          />
                          {cam.online ? 'Online' : 'Offline'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${recBadgeClass}`}
                        >
                          {recLabel}
                        </span>
                        {(health === 'stalled' || health === 'error') && cam.recordingError && (
                          <p className="mt-1 max-w-xs truncate font-mono text-[10px] text-red-700 dark:text-red-300">
                            {cam.recordingError}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {recentMotion ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2 py-0.5 text-[11px] font-medium text-white animate-pulse">
                            <ShieldAlert className="h-3 w-3" />
                            Movimento agora!
                          </span>
                        ) : cam.motionDetection ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              Ativa
                            </span>
                            {cam.lastMotionAt && (
                              <p className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                                últ. {new Date(cam.lastMotionAt).toLocaleTimeString('pt-BR')}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            Desativada
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap dark:text-slate-400">
                        {cam.lastRecordedAt
                          ? new Date(cam.lastRecordedAt).toLocaleTimeString('pt-BR')
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Últimas Detecções de Movimento */}
      <section
        aria-label="Últimas Detecções de Movimento"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Últimas Detecções de Movimento
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {motionEvents.length} registrada(s)
            </span>
          </div>
          <button
            type="button"
            onClick={() => (onOpenMotionEvents ? onOpenMotionEvents() : onNavigate('cameras'))}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Ver todas
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {motionEvents.length === 0 ? (
          <p className="px-6 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhuma detecção de movimento registrada ainda. Ative o botão{' '}
            <strong>Movimento</strong> nas câmeras desejadas para monitorar automaticamente.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {motionEvents.slice(0, 6).map((ev) => {
              const snapSrc = ev.snapshotUrl
                ? onGetMotionSnapshotUrl
                  ? onGetMotionSnapshotUrl(ev.snapshotUrl)
                  : ev.snapshotUrl
                : null;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() =>
                    onOpenMotionInTimeline
                      ? onOpenMotionInTimeline(ev)
                      : onOpenMotionEvents
                        ? onOpenMotionEvents()
                        : onNavigate('cameras')
                  }
                  title="Abrir esta detecção na linha do tempo de gravações"
                  className="flex items-center gap-3 rounded-lg border border-slate-200 p-2.5 text-left transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50"
                >
                  <div className="h-14 w-20 shrink-0 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800">
                    {snapSrc ? (
                      <img
                        src={snapSrc}
                        alt={`Movimento em ${ev.cameraName}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-400">
                        <ShieldAlert className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {ev.cameraName}
                      </p>
                      {isMotionCategory(ev.category) && (
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold leading-none ${MOTION_CATEGORY_META[ev.category].badgeCls}`}
                        >
                          {MOTION_CATEGORY_META[ev.category].label}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {ev.room} · {ev.intensity.toFixed(1)}%
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                      {new Date(ev.timestamp).toLocaleString('pt-BR')}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Topologia dos 5 Módulos */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Módulos do Servidor Central
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {moduleCards.map((mod) => {
            const Icon = mod.icon;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => onNavigate(mod.id)}
                className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/60"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {mod.title}
                      </h3>
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
                  </div>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{mod.protocols}</p>
                </div>
                <p className="mt-4 text-sm font-medium text-slate-800 tabular-nums dark:text-slate-200">
                  {mod.summary}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Controles Rápidos + Log em Tempo Real */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Acionamento Rápido
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('routines')}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              Ver rotinas
            </button>
          </div>

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {state.routines.slice(0, 3).map((routine) => (
              <div key={routine.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                    {routine.name}
                  </p>
                  <p className="text-xs text-slate-500 truncate dark:text-slate-400">
                    {routine.triggerType === 'cron'
                      ? `Agendada ${routine.cronTime}`
                      : 'Disparo manual'}{' '}
                    · {routine.actions.length} ações
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRunRoutine(routine.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Play className="h-3 w-3" />
                  Executar
                </button>
              </div>
            ))}

            {state.climate.slice(0, 2).map((ac) => (
              <div key={ac.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                    {ac.name}
                  </p>
                  <p className="text-xs text-slate-500 truncate dark:text-slate-400">
                    {ac.room} · {ac.protocol} ·{' '}
                    <span className="font-mono tabular-nums">{ac.targetTemp}°C</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleClimate(ac.id, !ac.power)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    ac.power
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Power className="h-3 w-3" />
                  {ac.power ? 'Ligado' : 'Desligado'}
                </button>
              </div>
            ))}

            {state.lighting.slice(0, 2).map((light) => (
              <div key={light.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                    {light.name}
                  </p>
                  <p className="text-xs text-slate-500 truncate dark:text-slate-400">
                    {light.room} · {light.protocol}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleLight(light.id, !light.power)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    light.power
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Power className="h-3 w-3" />
                  {light.power ? 'Ligado' : 'Desligado'}
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Barramento de Eventos (WebSocket)
            </h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
              {state.logs.length} recentes
            </span>
          </div>

          <div className="mt-4 max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {state.logs.slice(0, 12).map((entry) => (
              <div key={entry.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    {entry.module} · {entry.protocol}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString('pt-BR')}
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-slate-900 dark:text-slate-100">{entry.message}</p>
                <p className="mt-0.5 font-mono text-xs text-slate-500 truncate dark:text-slate-400">
                  {entry.payload}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
