import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Home,
  Pause,
  Play,
  Power,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {useState} from 'react';
import type {MediaDevice} from '../types/hub';

interface MediaModuleProps {
  devices: MediaDevice[];
  busyIds: Record<string, boolean>;
  onCommand: (id: string, payload: Record<string, unknown>) => void;
}

const QUICK_APPS = ['YouTube', 'Netflix', 'Prime Video', 'Spotify', 'Plex'];
const INPUT_SOURCES = ['HDMI 1', 'HDMI 2', 'HDMI ARC', 'Android TV'];

export function MediaModule({devices, busyIds, onCommand}: MediaModuleProps) {
  const [selectedId, setSelectedId] = useState<string>(devices[0]?.id ?? '');
  const selected = devices.find((d) => d.id === selectedId) ?? devices[0];

  if (!selected) {
    return null;
  }

  const isBusy = Boolean(busyIds[selected.id]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Módulo Mídia & TV
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Controle remoto local via ADB Android TV, LG WebOS SSAP, Samsung Tizen e Broadlink IR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {devices.map((dev) => (
            <button
              key={dev.id}
              type="button"
              onClick={() => setSelectedId(dev.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selected.id === dev.id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {dev.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controle Direcional e Reprodução */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-slate-900 truncate dark:text-slate-100">
                {selected.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {selected.room} · {selected.protocol}
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onCommand(selected.id, {power: !selected.power})}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selected.power
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {selected.power ? 'Ligada' : 'Standby'}
            </button>
          </div>

          {/* D-Pad Tátil */}
          <div className="mt-6 flex flex-col items-center border-y border-slate-100 py-6 dark:border-slate-800">
            <div className="grid grid-cols-3 gap-2">
              <div />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_DPAD_UP'})}
                aria-label="Navegar para cima"
                className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
              <div />

              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_DPAD_LEFT'})}
                aria-label="Navegar para esquerda"
                className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_DPAD_CENTER'})}
                className="flex h-12 w-12 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                OK
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_DPAD_RIGHT'})}
                aria-label="Navegar para direita"
                className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowRight className="h-4 w-4" />
              </button>

              <div />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_DPAD_DOWN'})}
                aria-label="Navegar para baixo"
                className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowDown className="h-4 w-4" />
              </button>
              <div />
            </div>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_BACK'})}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <CornerDownLeft className="h-3.5 w-3.5" />
                Voltar
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_HOME'})}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Home className="h-3.5 w-3.5" />
                Início
              </button>
            </div>
          </div>

          {/* Reprodução e Volume */}
          <div className="mt-5 space-y-5">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_MEDIA_PREVIOUS'})}
                aria-label="Faixa anterior"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  onCommand(selected.id, {
                    playing: !selected.playing,
                    keyCode: 'KEYCODE_MEDIA_PLAY_PAUSE',
                  })
                }
                aria-label={selected.playing ? 'Pausar' : 'Reproduzir'}
                className="flex h-10 px-5 items-center justify-center gap-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                {selected.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {selected.playing ? 'Pausar' : 'Reproduzir'}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onCommand(selected.id, {keyCode: 'KEYCODE_MEDIA_NEXT'})}
                aria-label="Próxima faixa"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">Volume</span>
                <span className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                  {selected.muted ? 'Mudo' : `${selected.volume}%`}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onCommand(selected.id, {muted: !selected.muted})}
                  aria-label="Alternar mudo"
                  className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {selected.muted ? (
                    <VolumeX className="h-4 w-4 text-red-600" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selected.volume}
                  onChange={(e) =>
                    onCommand(selected.id, {volume: Number(e.target.value), muted: false})
                  }
                  aria-label="Controle de volume"
                  className="w-full accent-slate-900 dark:accent-slate-100"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Aplicativos, Entradas HDMI e Comando Protocolo */}
        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Aplicativos Rápidos
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Atalho direto via Deep Link / Intent ADB ou WebOS Launcher.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {QUICK_APPS.map((app) => {
                  const active = selected.activeApp === app && selected.power;
                  return (
                    <button
                      key={app}
                      type="button"
                      disabled={isBusy}
                      onClick={() => onCommand(selected.id, {activeApp: app, power: true})}
                      className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {app}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-6 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Entradas & Fontes
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {INPUT_SOURCES.map((src) => {
                  const active = selected.source === src;
                  return (
                    <button
                      key={src}
                      type="button"
                      disabled={isBusy}
                      onClick={() => onCommand(selected.id, {source: src, power: true})}
                      className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {src}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Endpoint configurado</span>
              <span className="font-mono">{selected.endpoint}</span>
            </div>
            <div className="mt-2 rounded-lg bg-slate-950 p-3.5 font-mono text-xs text-slate-200">
              {selected.lastCommand}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
