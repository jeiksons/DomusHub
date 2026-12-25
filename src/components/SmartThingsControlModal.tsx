import {
  Check,
  Cloud,
  Droplets,
  Fan,
  Info,
  Lightbulb,
  Loader2,
  Lock,
  Minus,
  Moon,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import type {ClimateDevice, SmartThingsDeviceDetails} from '../types/hub';

interface SmartThingsControlModalProps {
  device: ClimateDevice;
  deviceId: string;
  onClose: () => void;
  onFetchDetails: (deviceId: string) => Promise<SmartThingsDeviceDetails>;
  onSendCommand: (id: string, payload: Record<string, unknown>) => Promise<unknown>;
  onUpdateDevice: (id: string, payload: {name?: string; room?: string}) => Promise<unknown>;
}

const MODE_LABELS: Record<string, string> = {
  cool: 'Resfriar',
  auto: 'Automático',
  dry: 'Desumidificar',
  fanOnly: 'Ventilar',
  wind: 'Ventilar',
  fan: 'Ventilar',
  heat: 'Aquecer',
};

const OPTIONAL_MODE_LABELS: Record<string, string> = {
  off: 'Normal',
  windFree: 'WindFree',
  windFreeSleep: 'WindFree Sono',
  speed: 'Rápido / Turbo',
  quiet: 'Silencioso',
  sleep: 'Sono Bom',
  smart: 'AI Auto',
  eco: 'Eco',
  energySave: 'Economia',
  twoStep: '2 Etapas',
  motionDirect: 'Fluxo Direto',
  motionIndirect: 'Fluxo Indireto',
  eComfort: 'Conforto',
};

const FAN_LABELS: Record<string, string> = {
  auto: 'Auto',
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
  turbo: 'Turbo',
};

const OSC_LABELS: Record<string, string> = {
  fixed: 'Fixa',
  vertical: 'Vertical',
  horizontal: 'Horizontal',
  all: '4D / Ambas',
  swing: 'Oscilando',
  off: 'Fixa',
};

function formatModeLabel(raw: string): string {
  return MODE_LABELS[raw] ?? raw;
}

function formatOptionalLabel(raw: string): string {
  return OPTIONAL_MODE_LABELS[raw] ?? raw;
}

function formatFanLabel(raw: string): string {
  return FAN_LABELS[raw] ?? raw;
}

function formatOscLabel(raw: string): string {
  return OSC_LABELS[raw] ?? raw;
}

export function SmartThingsControlModal({
  device,
  deviceId,
  onClose,
  onFetchDetails,
  onSendCommand,
  onUpdateDevice,
}: SmartThingsControlModalProps) {
  const [details, setDetails] = useState<SmartThingsDeviceDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [editName, setEditName] = useState(device.name);
  const [editRoom, setEditRoom] = useState(device.room);
  const [savingMeta, setSavingMeta] = useState(false);
  const [showCaps, setShowCaps] = useState(false);
  const [pendingTemp, setPendingTemp] = useState<number>(device.targetTemp);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await onFetchDetails(deviceId);
      setDetails(data);
      if (typeof data.targetTemp === 'number') {
        setPendingTemp(data.targetTemp);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar o SmartThings.');
    } finally {
      setLoading(false);
    }
  }, [deviceId, onFetchDetails]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const send = async (label: string, payload: Record<string, unknown>, patch?: Partial<SmartThingsDeviceDetails>) => {
    setSending(label);
    setError(null);
    setFeedback(null);
    try {
      await onSendCommand(device.id, payload);
      if (patch) {
        setDetails((prev) => (prev ? {...prev, ...patch} : prev));
      }
      setFeedback(`Comando "${label}" enviado ao Samsung SmartThings.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Falha ao enviar "${label}".`);
    } finally {
      setSending(null);
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    setSavingMeta(true);
    setError(null);
    setFeedback(null);
    try {
      await onUpdateDevice(device.id, {
        name: editName.trim(),
        room: editRoom.trim() || device.room,
      });
      setFeedback('Nome e cômodo atualizados no DomusHub.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar nome/cômodo.');
    } finally {
      setSavingMeta(false);
    }
  };

  const caps = new Set(details?.capabilities || []);
  const powerOn = details?.power ?? device.power;
  const minTemp = details?.minTemp ?? 16;
  const maxTemp = details?.maxTemp ?? 30;
  const ambientTemp = details?.ambientTemp ?? device.ambientTemp;
  const humidity = details?.humidity ?? device.humidity;

  const modes =
    details?.supportedModes && details.supportedModes.length > 0
      ? details.supportedModes
      : ['cool', 'auto', 'dry', 'fanOnly'];
  const optionalModes = details?.supportedOptionalModes ?? [];
  const fanModes =
    details?.supportedFanModes && details.supportedFanModes.length > 0
      ? details.supportedFanModes
      : ['auto', 'low', 'medium', 'high', 'turbo'];
  const oscModes =
    details?.supportedOscillationModes && details.supportedOscillationModes.length > 0
      ? details.supportedOscillationModes
      : ['fixed', 'vertical'];

  const hasLighting =
    caps.has('samsungce.airConditionerLighting') || details?.lighting !== undefined;
  const hasBeep =
    caps.has('samsungce.airConditionerBeep') || details?.beepEnabled !== undefined;
  const hasAutoClean =
    caps.has('custom.autoCleaningMode') || details?.autoClean !== undefined;
  const hasChildLock =
    caps.has('samsungce.individualControlLock') || details?.childLock !== undefined;
  const hasDnd = caps.has('custom.doNotDisturb') || details?.doNotDisturb !== undefined;
  const hasSpi = caps.has('custom.spiMode') || details?.spiMode !== undefined;
  const hasEnergy = Boolean(
    details?.energy &&
      (details.energy.powerWatts !== undefined || details.energy.energyKwh !== undefined),
  );
  const hasFilter = Boolean(details?.filter);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Cloud className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="font-display text-lg font-bold text-slate-900 truncate dark:text-slate-100">
                {details?.label || device.name}
              </h2>
              {details?.online !== undefined && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    details.online
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                  }`}
                >
                  {details.online ? 'Online' : 'Offline'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {device.room} · SmartThings API
              {details?.model ? ` · ${details.model.split('|')[0]}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDetails()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar controles SmartThings"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-300">
              {error}
            </div>
          )}

          {feedback && (
            <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
              <Check className="h-3.5 w-3.5 shrink-0" />
              {feedback}
            </div>
          )}

          {loading && !details ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
              Carregando funções reais do seu Samsung SmartThings...
            </div>
          ) : (
            <>
              {/* Energia + Temperatura */}
              <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Temperatura alvo
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-4xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {pendingTemp}°C
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        Ambiente {ambientTemp.toFixed(1)}°C · {humidity}% UR
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(sending) || pendingTemp <= minTemp}
                      onClick={() => {
                        const next = Math.max(minTemp, pendingTemp - 1);
                        setPendingTemp(next);
                        void send(`${next}°C`, {power: true, targetTemp: next}, {power: true, targetTemp: next});
                      }}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(sending) || pendingTemp >= maxTemp}
                      onClick={() => {
                        const next = Math.min(maxTemp, pendingTemp + 1);
                        setPendingTemp(next);
                        void send(`${next}°C`, {power: true, targetTemp: next}, {power: true, targetTemp: next});
                      }}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(sending)}
                      onClick={() =>
                        void send(
                          powerOn ? 'Desligar' : 'Ligar',
                          {power: !powerOn},
                          {power: !powerOn},
                        )
                      }
                      className={`inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-colors ${
                        powerOn
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                      {powerOn ? 'Ligado' : 'Desligado'}
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-3">
                  <span className="font-mono text-[11px] text-slate-400">{minTemp}°C</span>
                  <input
                    type="range"
                    min={minTemp}
                    max={maxTemp}
                    step={1}
                    value={pendingTemp}
                    onChange={(e) => setPendingTemp(Number(e.target.value))}
                    onMouseUp={() =>
                      void send(
                        `${pendingTemp}°C`,
                        {power: true, targetTemp: pendingTemp},
                        {power: true, targetTemp: pendingTemp},
                      )
                    }
                    onTouchEnd={() =>
                      void send(
                        `${pendingTemp}°C`,
                        {power: true, targetTemp: pendingTemp},
                        {power: true, targetTemp: pendingTemp},
                      )
                    }
                    className="h-2 flex-1 cursor-pointer accent-indigo-600"
                  />
                  <span className="font-mono text-[11px] text-slate-400">{maxTemp}°C</span>
                </div>
              </section>

              {/* Modo de operação */}
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Snowflake className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  Modo de operação
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {modes.map((m) => {
                    const active = details?.mode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() =>
                          void send(
                            `Modo ${formatModeLabel(m)}`,
                            {power: true, stMode: m},
                            {power: true, mode: m},
                          )
                        }
                        className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        {formatModeLabel(m)}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Modos especiais (WindFree / Turbo / Sono / Eco / AI) */}
              {optionalModes.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    Modos especiais (WindFree / Turbo / Eco / Sono)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {optionalModes.map((om) => {
                      const active = details?.optionalMode === om;
                      return (
                        <button
                          key={om}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              `Especial ${formatOptionalLabel(om)}`,
                              {optionalMode: om},
                              {optionalMode: om},
                            )
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-indigo-600 text-white'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {formatOptionalLabel(om)}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Ventilação & Oscilação */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <Fan className="h-3.5 w-3.5 text-slate-500" />
                    Velocidade do ventilador
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {fanModes.map((fm) => {
                      const active = details?.fanMode === fm;
                      return (
                        <button
                          key={fm}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              `Ventilação ${formatFanLabel(fm)}`,
                              {fanMode: fm},
                              {fanMode: fm},
                            )
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {formatFanLabel(fm)}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <Wind className="h-3.5 w-3.5 text-slate-500" />
                    Direção / oscilação do ar
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {oscModes.map((osc) => {
                      const active = details?.oscillationMode === osc;
                      return (
                        <button
                          key={osc}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              `Oscilação ${formatOscLabel(osc)}`,
                              {oscillationMode: osc},
                              {oscillationMode: osc},
                            )
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {formatOscLabel(osc)}
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* Funções extras suportadas pelo aparelho */}
              {(hasLighting || hasBeep || hasAutoClean || hasChildLock || hasDnd || hasSpi) && (
                <section className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                    Funções do aparelho
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {hasLighting && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = details?.lighting === 'on' ? 'off' : 'on';
                          void send(
                            `Visor ${next === 'on' ? 'ligado' : 'apagado'}`,
                            {lighting: next},
                            {lighting: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                          Luz do visor (display)
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.lighting === 'on'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.lighting === 'on' ? 'Ligada' : 'Apagada'}
                        </span>
                      </button>
                    )}

                    {hasBeep && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = !details?.beepEnabled;
                          void send(
                            `Bip ${next ? 'ativado' : 'silenciado'}`,
                            {beepEnabled: next},
                            {beepEnabled: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          {details?.beepEnabled ? (
                            <Volume2 className="h-3.5 w-3.5 text-sky-500" />
                          ) : (
                            <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                          )}
                          Som / Bip ao comandar
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.beepEnabled
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.beepEnabled ? 'Ativo' : 'Mudo'}
                        </span>
                      </button>
                    )}

                    {hasAutoClean && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = !details?.autoClean;
                          void send(
                            `Autolimpeza ${next ? 'ativada' : 'desativada'}`,
                            {autoClean: next},
                            {autoClean: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <Droplets className="h-3.5 w-3.5 text-cyan-500" />
                          Autolimpeza (Auto Clean)
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.autoClean
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.autoClean ? 'Ativa' : 'Desativada'}
                        </span>
                      </button>
                    )}

                    {hasChildLock && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = !details?.childLock;
                          void send(
                            `Trava ${next ? 'ativada' : 'desativada'}`,
                            {childLock: next},
                            {childLock: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <Lock className="h-3.5 w-3.5 text-amber-600" />
                          Trava de controle
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.childLock
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.childLock ? 'Travado' : 'Livre'}
                        </span>
                      </button>
                    )}

                    {hasDnd && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = !details?.doNotDisturb;
                          void send(
                            `Não perturbe ${next ? 'ativado' : 'desativado'}`,
                            {doNotDisturb: next},
                            {doNotDisturb: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <Moon className="h-3.5 w-3.5 text-indigo-500" />
                          Não perturbe
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.doNotDisturb
                              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.doNotDisturb ? 'Ativo' : 'Desativado'}
                        </span>
                      </button>
                    )}

                    {hasSpi && (
                      <button
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() => {
                          const next = details?.spiMode === 'on' ? 'off' : 'on';
                          void send(
                            `Purificador SPI ${next === 'on' ? 'ligado' : 'desligado'}`,
                            {spiMode: next},
                            {spiMode: next},
                          );
                        }}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                          Purificador / Ionizador SPI
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            details?.spiMode === 'on'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {details?.spiMode === 'on' ? 'Ligado' : 'Desligado'}
                        </span>
                      </button>
                    )}
                  </div>
                </section>
              )}

              {/* Noite Tropical (quando suportado) */}
              {(caps.has('custom.airConditionerTropicalNightMode') ||
                details?.tropicalNightTemp !== undefined) && (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <Moon className="h-3.5 w-3.5 text-indigo-500" />
                      Modo Noite Tropical
                    </span>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {details?.tropicalNightTemp && details.tropicalNightTemp > 0
                        ? `Ativo (${details.tropicalNightTemp} h programadas)`
                        : 'Desativado'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 2, 4, 6, 8].map((hrs) => {
                      const active = (details?.tropicalNightTemp ?? 0) === hrs;
                      return (
                        <button
                          key={hrs}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              hrs === 0 ? 'Noite Tropical off' : `Noite Tropical ${hrs}h`,
                              {tropicalNightTemp: hrs},
                              {tropicalNightTemp: hrs},
                            )
                          }
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                            active
                              ? 'bg-indigo-600 text-white'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {hrs === 0 ? 'Off' : `${hrs}h`}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Energia e Consumo */}
              {hasEnergy && details?.energy && (
                <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                    Consumo de energia
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {details.energy.powerWatts !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Potência agora
                        </span>
                        <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {details.energy.powerWatts} W
                        </div>
                      </div>
                    )}
                    {details.energy.energyKwh !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Total acumulado
                        </span>
                        <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {details.energy.energyKwh} kWh
                        </div>
                      </div>
                    )}
                    {details.energy.deltaEnergyKwh !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Último ciclo
                        </span>
                        <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {details.energy.deltaEnergyKwh} kWh
                        </div>
                      </div>
                    )}
                    {details.energy.savedEnergyKwh !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Economia AI
                        </span>
                        <div className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {details.energy.savedEnergyKwh} kWh
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Filtro de poeira */}
              {hasFilter && details?.filter && (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Filtro de poeira
                    </span>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Status: <strong className="text-slate-800 dark:text-slate-200">{details.filter.status || 'Normal'}</strong>
                      {details.filter.usagePercent !== undefined
                        ? ` · ${details.filter.usagePercent}% de uso`
                        : ''}
                      {details.filter.usageHours !== undefined
                        ? ` (${details.filter.usageHours} h${details.filter.capacityHours ? ` / ${details.filter.capacityHours} h` : ''})`
                        : ''}
                    </p>
                  </div>
                  {details.filter.canReset && (
                    <button
                      type="button"
                      disabled={Boolean(sending)}
                      onClick={() =>
                        void send('Resetar filtro', {resetDustFilter: true}, {
                          filter: {...details.filter, status: 'normal', usagePercent: 0, usageHours: 0},
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Resetar filtro
                    </button>
                  )}
                </section>
              )}

              {/* Gerenciamento no DomusHub */}
              <form
                onSubmit={handleSaveMeta}
                className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Info className="h-3.5 w-3.5 text-slate-500" />
                  Gerenciamento e informações do aparelho
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Nome exibido
                    </label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Cômodo
                    </label>
                    <input
                      type="text"
                      value={editRoom}
                      onChange={(e) => setEditRoom(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono break-all">
                    ID: {deviceId}
                    {details?.firmwareVersion ? ` · FW ${details.firmwareVersion}` : ''}
                  </span>
                  <button
                    type="submit"
                    disabled={savingMeta}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900"
                  >
                    {savingMeta ? 'Salvando...' : 'Salvar alterações'}
                  </button>
                </div>

                {details?.capabilities && details.capabilities.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowCaps((prev) => !prev)}
                      className="text-[11px] font-medium text-indigo-700 hover:underline dark:text-indigo-400"
                    >
                      {showCaps
                        ? 'Ocultar recursos SmartThings'
                        : `Ver todos os ${details.capabilities.length} recursos SmartThings suportados`}
                    </button>
                    {showCaps && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {details.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
