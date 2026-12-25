import {
  Activity,
  BarChart3,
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
import {useCallback, useEffect, useMemo, useState} from 'react';
import type {ClimateDevice, SmartThingsDeviceDetails, SmartThingsEnergySample} from '../types/hub';

interface SmartThingsControlModalProps {
  device: ClimateDevice;
  deviceId: string;
  onClose: () => void;
  onFetchDetails: (deviceId: string) => Promise<SmartThingsDeviceDetails>;
  onSendCommand: (id: string, payload: Record<string, unknown>) => Promise<unknown>;
  onUpdateDevice: (id: string, payload: {name?: string; room?: string}) => Promise<unknown>;
}

type ModalTab = 'controls' | 'info';
type EnergyPeriod = 'hourly' | 'daily' | 'weekly' | 'monthly';

const MODE_LABELS: Record<string, string> = {
  cool: 'Fresco',
  auto: 'Automático',
  dry: 'Desumidificar',
  fanOnly: 'Ventilar',
  wind: 'Ventilar',
  fan: 'Ventilar',
  heat: 'Aquecer',
};

const MODE_STATUS_LABELS: Record<string, string> = {
  cool: 'Resfriamento',
  auto: 'Automático',
  dry: 'Desumidificação',
  fanOnly: 'Ventilação',
  wind: 'Ventilação',
  fan: 'Ventilação',
  heat: 'Aquecimento',
};

const FAN_LABELS: Record<string, string> = {
  auto: 'Automático',
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
  turbo: 'Turbo',
};

const OSC_LABELS: Record<string, string> = {
  fixed: 'Fixo',
  vertical: 'Vertical',
  horizontal: 'Horizontal',
  all: '4D / Todas',
  swing: 'Oscilando',
  off: 'Fixo',
};

const DEFAULT_STEP_LEVELS = [
  {value: 100, label: 'Padrão (100%)'},
  {value: 80, label: '80%'},
  {value: 60, label: '60%'},
  {value: 40, label: '40%'},
  {value: 20, label: '20%'},
];

const TARIFF_STORAGE_KEY = 'domushub:smartthings:tariff_brl';

function ToggleRow({
  title,
  description,
  checked,
  disabled,
  icon,
  onToggle,
}: {
  title: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
          {icon}
          <span>{title}</span>
        </div>
        {description && (
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
          checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5.5' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
}

function formatKwh(value: number): string {
  return `${value.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})} kWh`;
}

function aggregateEnergyBuckets(
  samples: SmartThingsEnergySample[],
  period: EnergyPeriod,
): Array<{label: string; kwh: number; avgWatts: number}> {
  if (!samples || samples.length === 0) return [];
  const map = new Map<string, {label: string; deltaSum: number; wattsSum: number; count: number; minE?: number; maxE?: number}>();

  for (const s of samples) {
    const d = new Date(s.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    let key = '';
    let label = '';
    if (period === 'hourly') {
      key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`;
      label = `${String(d.getHours()).padStart(2, '0')}h`;
    } else if (period === 'daily') {
      key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    } else if (period === 'weekly') {
      const startOfWeek = new Date(d);
      startOfWeek.setDate(d.getDate() - d.getDay());
      key = `${startOfWeek.getFullYear()}-${startOfWeek.getMonth()}-${startOfWeek.getDate()}`;
      label = `S${String(startOfWeek.getDate()).padStart(2, '0')}/${String(startOfWeek.getMonth() + 1).padStart(2, '0')}`;
    } else {
      key = `${d.getFullYear()}-${d.getMonth()}`;
      label = d.toLocaleDateString('pt-BR', {month: 'short'}).replace('.', '');
    }

    const bucket = map.get(key) ?? {label, deltaSum: 0, wattsSum: 0, count: 0};
    if (typeof s.deltaEnergyKwh === 'number') bucket.deltaSum += s.deltaEnergyKwh;
    if (typeof s.powerWatts === 'number') {
      bucket.wattsSum += s.powerWatts;
      bucket.count++;
    }
    if (typeof s.energyKwh === 'number') {
      bucket.minE = bucket.minE === undefined ? s.energyKwh : Math.min(bucket.minE, s.energyKwh);
      bucket.maxE = bucket.maxE === undefined ? s.energyKwh : Math.max(bucket.maxE, s.energyKwh);
    }
    map.set(key, bucket);
  }

  return Array.from(map.values())
    .slice(-8)
    .map((b) => {
      const rangeDiff =
        b.maxE !== undefined && b.minE !== undefined ? Math.max(0, b.maxE - b.minE) : 0;
      const kwh = Number(Math.max(b.deltaSum, rangeDiff).toFixed(3));
      const avgWatts = b.count > 0 ? Math.round(b.wattsSum / b.count) : 0;
      return {label: b.label, kwh, avgWatts};
    });
}

export function SmartThingsControlModal({
  device,
  deviceId,
  onClose,
  onFetchDetails,
  onSendCommand,
  onUpdateDevice,
}: SmartThingsControlModalProps) {
  const [tab, setTab] = useState<ModalTab>('controls');
  const [energyPeriod, setEnergyPeriod] = useState<EnergyPeriod>('daily');
  const [tariffBrl, setTariffBrl] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(TARIFF_STORAGE_KEY));
      return Number.isFinite(saved) && saved > 0 ? saved : 0.9;
    } catch {
      return 0.9;
    }
  });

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

  const send = async (
    label: string,
    payload: Record<string, unknown>,
    patch?: Partial<SmartThingsDeviceDetails>,
  ) => {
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
      : ['auto', 'cool', 'dry', 'wind'];
  const fanModes =
    details?.supportedFanModes && details.supportedFanModes.length > 0
      ? details.supportedFanModes
      : ['auto', 'low', 'medium', 'high', 'turbo'];
  const oscModes =
    details?.supportedOscillationModes && details.supportedOscillationModes.length > 0
      ? details.supportedOscillationModes
      : ['fixed', 'vertical', 'horizontal', 'all'];

  const optMode = details?.optionalMode ?? 'off';
  const supportedOpt = new Set(details?.supportedOptionalModes || []);
  const hasWindFree = supportedOpt.has('windFree') || supportedOpt.size === 0;
  const hasSpeed = supportedOpt.has('speed');
  const hasQuiet = supportedOpt.has('quiet');
  const hasSleep = supportedOpt.has('sleep') || supportedOpt.has('windFreeSleep');
  const hasStepCooling = caps.has('samsungce.stepCooling') || details?.stepCooling !== undefined;
  const hasLighting =
    caps.has('samsungce.airConditionerLighting') || details?.lighting !== undefined;
  const hasBeep =
    caps.has('samsungce.airConditionerBeep') || details?.beepEnabled !== undefined;
  const hasAutoClean =
    caps.has('custom.autoCleaningMode') || details?.autoClean !== undefined;
  const hasAlwaysOn =
    caps.has('samsungce.alwaysOnSensing') || details?.alwaysOnSensing !== undefined;
  const hasWelcomeCooling =
    caps.has('samsungce.welcomeCooling') || details?.welcomeCooling !== undefined;
  const hasChildLock = details?.childLock !== undefined;
  const hasPowerSaveAway = details?.powerSavingWhileAway !== undefined;

  const energySamples = useMemo(() => details?.energy?.samples ?? [], [details?.energy?.samples]);
  const energyBuckets = useMemo(
    () => aggregateEnergyBuckets(energySamples, energyPeriod),
    [energySamples, energyPeriod],
  );
  const maxBucketKwh = Math.max(0.01, ...energyBuckets.map((b) => b.kwh));

  // Local 7-day usage pattern from real synced history
  const usagePattern = useMemo(() => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recent = energySamples.filter((s) => new Date(s.timestamp).getTime() >= cutoff);
    const active = recent.filter((s) => s.power);
    const temps = active
      .map((s) => s.targetTemp)
      .filter((t): t is number => typeof t === 'number');
    const avgTemp = temps.length > 0 ? Math.round(temps.reduce((a, b) => a + b, 0) / temps.length) : pendingTemp;
    const minT = temps.length > 0 ? Math.min(...temps) : pendingTemp;
    const maxT = temps.length > 0 ? Math.max(...temps) : pendingTemp;
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    for (const s of active) {
      dayCounts[new Date(s.timestamp).getDay()]++;
    }
    return {count: active.length, avgTemp, minT, maxT, dayCounts};
  }, [energySamples, pendingTemp]);

  const remainingFilterPct =
    details?.filter?.remainingPercent ??
    (details?.filter?.usagePercent !== undefined
      ? Math.max(0, 100 - details.filter.usagePercent)
      : undefined);

  const stepOptions =
    details?.supportedStepCooling && details.supportedStepCooling.length > 0
      ? [...details.supportedStepCooling]
          .sort((a, b) => Number(b) - Number(a))
          .map((v) => ({
            value: v,
            label:
              Number(v) === 120
                ? 'Turbo (120%)'
                : Number(v) === 100
                  ? 'Padrão (100%)'
                  : typeof v === 'number'
                    ? `${v}%`
                    : String(v),
          }))
      : DEFAULT_STEP_LEVELS;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4">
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
              {device.room} · Samsung SmartThings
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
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
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
              Sincronizando funções reais do SmartThings...
            </div>
          ) : tab === 'controls' ? (
            <>
              {/* Banner de status + temperatura ambiente + Power */}
              <div
                className={`flex items-center justify-between gap-4 rounded-2xl p-5 text-white transition-colors ${
                  powerOn
                    ? 'bg-gradient-to-r from-indigo-600 via-sky-500 to-cyan-500'
                    : 'bg-slate-700 dark:bg-slate-800'
                }`}
              >
                <div>
                  <span className="text-xs font-medium opacity-90">
                    {powerOn
                      ? MODE_STATUS_LABELS[details?.mode || 'cool'] || 'Ligado'
                      : 'Desligado'}
                  </span>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="font-mono text-4xl font-bold tabular-nums">
                      {ambientTemp.toFixed(0)}°C
                    </span>
                    <span className="text-xs opacity-85">{humidity}% UR</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={Boolean(sending)}
                  onClick={() =>
                    void send(powerOn ? 'Desligar' : 'Ligar', {power: !powerOn}, {power: !powerOn})
                  }
                  aria-label={powerOn ? 'Desligar ar-condicionado' : 'Ligar ar-condicionado'}
                  className={`flex h-12 w-12 items-center justify-center rounded-full shadow-md transition-transform active:scale-95 ${
                    powerOn ? 'bg-white text-indigo-700' : 'bg-white/20 text-white hover:bg-white/30'
                  }`}
                >
                  <Power className="h-5 w-5" />
                </button>
              </div>

              {/* Modo */}
              <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <Snowflake className="h-3.5 w-3.5 text-sky-500" />
                  Modo
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {modes.map((m) => {
                    const active = details?.mode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={Boolean(sending)}
                        onClick={() =>
                          void send(
                            `Modo ${MODE_LABELS[m] || m}`,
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
                        {MODE_LABELS[m] || m}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Definir temperatura */}
              <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Definir temperatura
                    </span>
                    <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {pendingTemp}°C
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
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40"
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
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <span className="font-mono text-[11px] text-slate-400">{minTemp}</span>
                  <input
                    type="range"
                    min={minTemp}
                    max={maxTemp}
                    step={1}
                    value={pendingTemp}
                    onChange={(e) => setPendingTemp(Number(e.target.value))}
                    onMouseUp={() =>
                      void send(`${pendingTemp}°C`, {power: true, targetTemp: pendingTemp}, {power: true, targetTemp: pendingTemp})
                    }
                    onTouchEnd={() =>
                      void send(`${pendingTemp}°C`, {power: true, targetTemp: pendingTemp}, {power: true, targetTemp: pendingTemp})
                    }
                    className="h-2 flex-1 cursor-pointer accent-indigo-600"
                  />
                  <span className="font-mono text-[11px] text-slate-400">{maxTemp}</span>
                </div>
              </section>

              {/* Intensidade do vento & Direção do vento */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <Fan className="h-3.5 w-3.5 text-sky-500" />
                    Intensidade do vento
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {fanModes.map((fm) => {
                      const active = details?.fanMode === fm;
                      return (
                        <button
                          key={fm}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(`Vento ${FAN_LABELS[fm] || fm}`, {fanMode: fm}, {fanMode: fm})
                          }
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {FAN_LABELS[fm] || fm}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <Wind className="h-3.5 w-3.5 text-indigo-500" />
                    Direção do vento
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {oscModes.map((osc) => {
                      const active = details?.oscillationMode === osc;
                      return (
                        <button
                          key={osc}
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              `Direção ${OSC_LABELS[osc] || osc}`,
                              {oscillationMode: osc},
                              {oscillationMode: osc},
                            )
                          }
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {OSC_LABELS[osc] || osc}
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* WindFree, Resfriamento em 5 etapas, Máx. (rápido), Silencioso */}
              <div className="space-y-2.5">
                {hasWindFree && (
                  <ToggleRow
                    title="WindFree"
                    checked={optMode === 'windFree' || optMode === 'windFreeSleep'}
                    disabled={Boolean(sending)}
                    icon={<Sparkles className="h-4 w-4 text-sky-500" />}
                    onToggle={() => {
                      const next =
                        optMode === 'windFree' || optMode === 'windFreeSleep' ? 'off' : 'windFree';
                      void send(
                        next === 'windFree' ? 'WindFree ligado' : 'WindFree desligado',
                        {optionalMode: next},
                        {optionalMode: next},
                      );
                    }}
                  />
                )}

                {hasStepCooling && (
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          Resfriamento em 5 etapas
                        </div>
                        <p className="text-[11px] text-indigo-600 dark:text-indigo-400">
                          {details?.stepCooling !== undefined
                            ? Number(details.stepCooling) === 120
                              ? 'Atual: Turbo (120%)'
                              : Number(details.stepCooling) === 100
                                ? 'Atual: Padrão (100%)'
                                : `Atual: ${details.stepCooling}${typeof details.stepCooling === 'number' ? '%' : ''}`
                            : 'Padrão (100%)'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {stepOptions.map((opt) => {
                          const active = String(details?.stepCooling ?? 100) === String(opt.value);
                          return (
                            <button
                              key={String(opt.value)}
                              type="button"
                              disabled={Boolean(sending)}
                              onClick={() =>
                                void send(
                                  `Resfriamento ${opt.label}`,
                                  {stepCooling: opt.value},
                                  {stepCooling: opt.value},
                                )
                              }
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                                active
                                  ? 'bg-indigo-600 text-white'
                                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {hasSpeed && (
                  <ToggleRow
                    title="Máx. (rápido)"
                    checked={optMode === 'speed'}
                    disabled={Boolean(sending)}
                    icon={<Zap className="h-4 w-4 text-amber-500" />}
                    onToggle={() => {
                      const next = optMode === 'speed' ? 'off' : 'speed';
                      void send(
                        next === 'speed' ? 'Máx. rápido ligado' : 'Máx. rápido desligado',
                        {optionalMode: next},
                        {optionalMode: next},
                      );
                    }}
                  />
                )}

                {hasQuiet && (
                  <ToggleRow
                    title="Silencioso"
                    checked={optMode === 'quiet'}
                    disabled={Boolean(sending)}
                    icon={<Moon className="h-4 w-4 text-indigo-500" />}
                    onToggle={() => {
                      const next = optMode === 'quiet' ? 'off' : 'quiet';
                      void send(
                        next === 'quiet' ? 'Silencioso ligado' : 'Silencioso desligado',
                        {optionalMode: next},
                        {optionalMode: next},
                      );
                    }}
                  />
                )}
              </div>

              {/* Programação (igual ao app SmartThings) */}
              <div className="space-y-2.5 pt-1">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Programação
                </h3>

                {hasSleep && (
                  <ToggleRow
                    title="Dormir bem"
                    description="O ar-condicionado funciona pelo tempo definido e depois desliga."
                    checked={optMode === 'sleep' || optMode === 'windFreeSleep'}
                    disabled={Boolean(sending)}
                    icon={<Moon className="h-4 w-4 text-indigo-500" />}
                    onToggle={() => {
                      const isActive = optMode === 'sleep' || optMode === 'windFreeSleep';
                      const next = isActive
                        ? 'off'
                        : supportedOpt.has('sleep')
                          ? 'sleep'
                          : 'windFreeSleep';
                      void send(
                        isActive ? 'Dormir bem desativado' : 'Dormir bem ativado',
                        {optionalMode: next},
                        {optionalMode: next},
                      );
                    }}
                  />
                )}

                {hasWelcomeCooling && (
                  <ToggleRow
                    title="Climatização de Boas-vindas"
                    description="Receba aviso para ativar o ar-condicionado ao se aproximar de casa."
                    checked={Boolean(details?.welcomeCooling)}
                    disabled={Boolean(sending)}
                    icon={<Cloud className="h-4 w-4 text-sky-500" />}
                    onToggle={() => {
                      const next = !details?.welcomeCooling;
                      void send(
                        `Boas-vindas ${next ? 'ativado' : 'desativado'}`,
                        {welcomeCooling: next},
                        {welcomeCooling: next},
                      );
                    }}
                  />
                )}

                {hasAutoClean && (
                  <ToggleRow
                    title="Limpar automaticamente"
                    description="Seque de forma higiênica toda a umidade interna ao desligar o aparelho."
                    checked={Boolean(details?.autoClean)}
                    disabled={Boolean(sending)}
                    icon={<Droplets className="h-4 w-4 text-cyan-500" />}
                    onToggle={() => {
                      const next = !details?.autoClean;
                      void send(
                        `Limpeza automática ${next ? 'ativada' : 'desativada'}`,
                        {autoClean: next},
                        {autoClean: next},
                      );
                    }}
                  />
                )}

                {hasAlwaysOn && (
                  <ToggleRow
                    title="Sensor sempre ligado"
                    description="Monitore umidade e temperatura mesmo com o ar-condicionado desligado."
                    checked={Boolean(details?.alwaysOnSensing)}
                    disabled={Boolean(sending)}
                    icon={<Activity className="h-4 w-4 text-emerald-500" />}
                    onToggle={() => {
                      const next = !details?.alwaysOnSensing;
                      void send(
                        `Sensor sempre ligado ${next ? 'ativado' : 'desativado'}`,
                        {alwaysOnSensing: next},
                        {alwaysOnSensing: next},
                      );
                    }}
                  />
                )}

                {hasLighting && (
                  <ToggleRow
                    title="Iluminação"
                    description="Liga ou apaga a luz do visor (display) do ar-condicionado."
                    checked={details?.lighting === 'on'}
                    disabled={Boolean(sending)}
                    icon={<Lightbulb className="h-4 w-4 text-amber-500" />}
                    onToggle={() => {
                      const next = details?.lighting === 'on' ? 'off' : 'on';
                      void send(
                        `Iluminação ${next === 'on' ? 'ligada' : 'apagada'}`,
                        {lighting: next},
                        {lighting: next},
                      );
                    }}
                  />
                )}

                {hasBeep && (
                  <ToggleRow
                    title="Bipe"
                    description="Ativa ou silencia o som ao enviar comandos."
                    checked={Boolean(details?.beepEnabled)}
                    disabled={Boolean(sending)}
                    icon={
                      details?.beepEnabled ? (
                        <Volume2 className="h-4 w-4 text-sky-500" />
                      ) : (
                        <VolumeX className="h-4 w-4 text-slate-400" />
                      )
                    }
                    onToggle={() => {
                      const next = !details?.beepEnabled;
                      void send(
                        `Bipe ${next ? 'ativado' : 'silenciado'}`,
                        {beepEnabled: next},
                        {beepEnabled: next},
                      );
                    }}
                  />
                )}

                {hasChildLock && (
                  <ToggleRow
                    title="Trava de controle"
                    checked={Boolean(details?.childLock)}
                    disabled={Boolean(sending)}
                    icon={<Lock className="h-4 w-4 text-amber-600" />}
                    onToggle={() => {
                      const next = !details?.childLock;
                      void send(
                        `Trava ${next ? 'ativada' : 'desativada'}`,
                        {childLock: next},
                        {childLock: next},
                      );
                    }}
                  />
                )}

                {hasPowerSaveAway && (
                  <ToggleRow
                    title="AI Energy / Economia ao sair"
                    checked={Boolean(details?.powerSavingWhileAway)}
                    disabled={Boolean(sending)}
                    icon={<ShieldCheck className="h-4 w-4 text-emerald-600" />}
                    onToggle={() => {
                      const next = !details?.powerSavingWhileAway;
                      void send(
                        `Economia ao sair ${next ? 'ativada' : 'desativada'}`,
                        {powerSavingWhileAway: next},
                        {powerSavingWhileAway: next},
                      );
                    }}
                  />
                )}
              </div>
            </>
          ) : (
            <>
              {/* Informações úteis (Cuidados / Diagnóstico / Microfiltro / Padrão / Energia) */}
              <div className="rounded-2xl bg-gradient-to-r from-indigo-600 to-sky-500 p-5 text-white">
                <span className="text-xs opacity-90">Cuidados com o dispositivo</span>
                <div className="mt-1 font-display text-2xl font-bold">
                  {details?.online === false ? 'Verifique a conexão.' : 'Bem cuidado.'}
                </div>
              </div>

              {/* Diagnóstico */}
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Diagnóstico
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Status:{' '}
                    <strong className="text-indigo-600 dark:text-indigo-400">
                      {details?.selfCheck?.errors?.length ? `${details.selfCheck.errors.length} alerta(s)` : 'Normal'}
                    </strong>
                    {details?.selfCheck?.status && details.selfCheck.status !== 'ready'
                      ? ` · ${details.selfCheck.status}`
                      : ''}
                  </p>
                </div>
                {details?.selfCheck?.supported && (
                  <button
                    type="button"
                    disabled={Boolean(sending)}
                    onClick={() =>
                      details.selfCheck?.status === 'running'
                        ? void send('Cancelar diagnóstico', {cancelSelfCheck: true})
                        : void send('Iniciar diagnóstico', {startSelfCheck: true})
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    {details.selfCheck?.status === 'running'
                      ? 'Cancelar verificação'
                      : 'Executar verificação'}
                  </button>
                )}
              </section>

              {/* Status do Care / Microfiltro */}
              {details?.filter && (
                <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Status do Care · Microfiltro
                      </h3>
                      <p className="mt-0.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                        {details.filter.status === 'replace' ? 'Trocar / Limpar' : 'Bom'}
                        {details.filter.usageHours !== undefined
                          ? ` (${details.filter.usageHours} h${details.filter.capacityHours ? ` / ${details.filter.capacityHours} h` : ''})`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {remainingFilterPct !== undefined && (
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          {remainingFilterPct}%
                        </span>
                      )}
                      {details.filter.canReset && (
                        <button
                          type="button"
                          disabled={Boolean(sending)}
                          onClick={() =>
                            void send(
                              'Resetar filtro',
                              {resetDustFilter: true},
                              {
                                filter: {
                                  ...details.filter,
                                  status: 'normal',
                                  usagePercent: 0,
                                  remainingPercent: 100,
                                  usageHours: 0,
                                },
                              },
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Resetar
                        </button>
                      )}
                    </div>
                  </div>
                  {remainingFilterPct !== undefined && (
                    <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all"
                        style={{width: `${remainingFilterPct}%`}}
                      />
                    </div>
                  )}
                </section>
              )}

              {/* Padrão de uso (últimos 7 dias salvos pelo DomusHub) */}
              <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Padrão de uso
                    </h3>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Últimos 7 dias registrados no DomusHub
                    </p>
                    <div className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
                      {usagePattern.count} registro(s)
                    </div>
                  </div>
                  <div className="flex items-end gap-1.5 h-12">
                    {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((dLabel, idx) => {
                      const maxC = Math.max(1, ...usagePattern.dayCounts);
                      const pct = Math.round((usagePattern.dayCounts[idx] / maxC) * 100);
                      return (
                        <div key={`${dLabel}-${idx}`} className="flex flex-col items-center gap-1">
                          <div className="flex h-8 w-2 items-end overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                            <div
                              className="w-full rounded-full bg-indigo-600"
                              style={{height: `${Math.max(12, pct)}%`}}
                            />
                          </div>
                          <span className="text-[10px] text-slate-400">{dLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Temp. média</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {usagePattern.avgTemp}°C ({usagePattern.minT}~{usagePattern.maxT}°C)
                  </span>
                </div>
              </section>

              {/* Uso de energia & Histórico (com gráfico + tarifa R$/kWh) */}
              {details?.energy && (
                <section className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <BarChart3 className="h-4 w-4 text-sky-500" />
                      Uso de energia & Histórico
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Tarifa R$/kWh
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={tariffBrl}
                        onChange={(e) => {
                          const v = Math.max(0.01, Number(e.target.value) || 0.9);
                          setTariffBrl(v);
                          try {
                            localStorage.setItem(TARIFF_STORAGE_KEY, String(v));
                          } catch {
                            // ignore
                          }
                        }}
                        className="w-16 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </label>
                  </div>

                  {/* Período */}
                  <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                    {(
                      [
                        ['hourly', 'Por hora'],
                        ['daily', 'Diário'],
                        ['weekly', 'Semanal'],
                        ['monthly', 'Mensal'],
                      ] as Array<[EnergyPeriod, string]>
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setEnergyPeriod(key)}
                        className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                          energyPeriod === key
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {details.energy.powerWatts !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Agora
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
                        <div className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatKwh(details.energy.energyKwh)}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBrl(details.energy.energyKwh * tariffBrl)}
                        </div>
                      </div>
                    )}
                    {details.energy.deltaEnergyKwh !== undefined && (
                      <div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Último ciclo
                        </span>
                        <div className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {details.energy.deltaEnergyKwh.toLocaleString('pt-BR', {
                            minimumFractionDigits: 3,
                          })}{' '}
                          kWh
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBrl(details.energy.deltaEnergyKwh * tariffBrl)}
                        </div>
                      </div>
                    )}
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Economia
                      </span>
                      <div className="font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatKwh(details.energy.savedEnergyKwh ?? 0)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {formatBrl((details.energy.savedEnergyKwh ?? 0) * tariffBrl)}
                      </div>
                    </div>
                  </div>

                  {/* Gráfico de barras real */}
                  {energyBuckets.length > 0 ? (
                    <div className="pt-2">
                      <div className="flex h-32 items-end justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 pt-4 pb-2 dark:border-slate-800 dark:bg-slate-950/40">
                        {energyBuckets.map((b, i) => {
                          const hPct = Math.max(8, Math.round((b.kwh / maxBucketKwh) * 100));
                          return (
                            <div
                              key={`${b.label}-${i}`}
                              title={`${b.label}: ${b.kwh} kWh · ${b.avgWatts} W médio`}
                              className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                            >
                              <div
                                className="w-full max-w-[36px] rounded-t-md bg-sky-500 transition-all"
                                style={{height: `${hPct}%`}}
                              />
                              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                {b.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        O gráfico acumula automaticamente leituras reais do SmartThings a cada
                        atualização ({energySamples.length} leitura(s) salva(s)).
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Primeira leitura registrada! Continue sincronizando para preencher o histórico
                      por hora, diário, semanal e mensal.
                    </p>
                  )}

                  <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                    <span className="text-slate-500 dark:text-slate-400">AI Energy Mode</span>
                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                      {details.energy.aiEnergyMode ? 'Em uso' : 'Disponível no app'}
                    </span>
                  </div>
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
                  <div className="border-t border-slate-100 pt-2 dark:border-slate-800">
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

        {/* Bottom navigation matching SmartThings app ("Controlos" / "Informações úteis") */}
        <div className="grid grid-cols-2 border-t border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setTab('controls')}
            className={`inline-flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-colors ${
              tab === 'controls'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Controlos
          </button>
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`inline-flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-colors ${
              tab === 'info'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Lightbulb className="h-3.5 w-3.5" />
            Informações úteis
          </button>
        </div>
      </div>
    </div>
  );
}
