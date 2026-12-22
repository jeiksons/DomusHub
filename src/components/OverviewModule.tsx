import {ArrowRight, Camera, Lightbulb, Play, Power, Thermometer, Tv, Workflow} from 'lucide-react';
import type {HubState, NavSection} from '../types/hub';

interface OverviewModuleProps {
  state: HubState;
  onNavigate: (section: NavSection) => void;
  onRunRoutine: (id: string) => void;
  onToggleLight: (id: string, power: boolean) => void;
  onToggleClimate: (id: string, power: boolean) => void;
}

export function OverviewModule({
  state,
  onNavigate,
  onRunRoutine,
  onToggleLight,
  onToggleClimate,
}: OverviewModuleProps) {
  const activeLights = state.lighting.filter((d) => d.kind === 'light' && d.power).length;
  const totalLights = state.lighting.filter((d) => d.kind === 'light').length;
  const activeAc = state.climate.filter((d) => d.power).length;
  const totalWatts = state.lighting
    .filter((d) => d.kind === 'outlet')
    .reduce((acc, d) => acc + (d.powerWatts ?? 0), 0);
  const activeRoutines = state.routines.filter((r) => r.enabled).length;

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
            {state.cameras.filter((c) => c.online).length}/{state.cameras.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {state.cameras.filter((c) => c.recording).length} gravando em fluxo contínuo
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
