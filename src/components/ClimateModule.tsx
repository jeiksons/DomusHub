import {Droplets, Fan, Minus, Plus, Power, Radio, Snowflake, Trash2, Wind, X} from 'lucide-react';
import {useState} from 'react';
import type {ClimateDevice, ClimateMode, ClimateProtocol, FanSpeed} from '../types/hub';

interface ClimateModuleProps {
  devices: ClimateDevice[];
  busyIds: Record<string, boolean>;
  showAddModal: boolean;
  onOpenAddModal: () => void;
  onCloseAddModal: () => void;
  onCommand: (id: string, payload: Record<string, unknown>) => void;
  onAddDevice: (payload: {
    name: string;
    room: string;
    protocol: ClimateProtocol;
    endpoint: string;
  }) => Promise<void>;
  onDeleteDevice: (id: string) => void;
}

const MODE_OPTIONS: Array<{value: ClimateMode; label: string; icon: typeof Snowflake}> = [
  {value: 'cool', label: 'Resfriar', icon: Snowflake},
  {value: 'fan', label: 'Ventilar', icon: Wind},
  {value: 'dry', label: 'Desumidificar', icon: Droplets},
  {value: 'auto', label: 'Automático', icon: Fan},
];

const FAN_OPTIONS: Array<{value: FanSpeed; label: string}> = [
  {value: 'low', label: 'Baixa'},
  {value: 'medium', label: 'Média'},
  {value: 'high', label: 'Alta'},
  {value: 'turbo', label: 'Turbo'},
];

const ENDPOINT_HINTS: Record<ClimateProtocol, string> = {
  'SmartThings API': 'st://device/<device-id> (Token PAT no servidor)',
  'Tuya LAN': '192.168.1.54 · id=<device_id> · key=<local_key>',
  'Broadlink IR': '192.168.1.60 · RM4 Mini',
};

export function ClimateModule({
  devices,
  busyIds,
  showAddModal,
  onOpenAddModal,
  onCloseAddModal,
  onCommand,
  onAddDevice,
  onDeleteDevice,
}: ClimateModuleProps) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Quarto Hóspedes');
  const [protocol, setProtocol] = useState<ClimateProtocol>('Tuya LAN');
  const [endpoint, setEndpoint] = useState('192.168.1.56 · id=bf01a2c3');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onAddDevice({
      name: name.trim(),
      room: room.trim() || 'Sala de Estar',
      protocol,
      endpoint: endpoint.trim() || '192.168.1.56',
    });
    setName('');
    onCloseAddModal();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Módulo Clima
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Controle local e em nuvem via SmartThings API, Tuya LAN e transmissores Broadlink IR.
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
          {devices.filter((d) => d.power).length} de {devices.length} unidades ativas
        </div>
      </div>

      {devices.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Nenhum ar-condicionado cadastrado.
          </p>
          <button
            type="button"
            onClick={onOpenAddModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar Ar-Condicionado
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
          {devices.map((device) => {
            const isBusy = Boolean(busyIds[device.id]);
            return (
              <article
                key={device.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-semibold text-slate-900 truncate dark:text-slate-100">
                        {device.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {device.room} · {device.protocol}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onCommand(device.id, {power: !device.power})}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        device.power
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                      {device.power ? 'Ligado' : 'Desligado'}
                    </button>
                  </div>

                  {/* Temperatura Alvo e Sensores */}
                  <div className="mt-6 flex items-center justify-between border-y border-slate-100 py-5 dark:border-slate-800">
                    <div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Temperatura alvo
                      </span>
                      <div className="mt-1 font-display text-4xl font-bold text-slate-900 font-mono tabular-nums dark:text-slate-100">
                        {device.targetTemp}°C
                      </div>
                      <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
                        Ambiente {device.ambientTemp.toFixed(1)}°C · {device.humidity}% UR
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy || device.targetTemp <= 16}
                        onClick={() =>
                          onCommand(device.id, {power: true, targetTemp: device.targetTemp - 1})
                        }
                        aria-label={`Reduzir temperatura de ${device.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || device.targetTemp >= 30}
                        onClick={() =>
                          onCommand(device.id, {power: true, targetTemp: device.targetTemp + 1})
                        }
                        aria-label={`Aumentar temperatura de ${device.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Modos de Operação */}
                  <div className="mt-5 space-y-4">
                    <div>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Modo de operação
                      </span>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        {MODE_OPTIONS.map((opt) => {
                          const Icon = opt.icon;
                          const active = device.mode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={isBusy}
                              onClick={() => onCommand(device.id, {power: true, mode: opt.value})}
                              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Ventilação
                      </span>
                      <div className="mt-2 grid grid-cols-4 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                        {FAN_OPTIONS.map((fan) => {
                          const active = device.fanSpeed === fan.value;
                          return (
                            <button
                              key={fan.value}
                              type="button"
                              disabled={isBusy}
                              onClick={() => onCommand(device.id, {fanSpeed: fan.value})}
                              className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                              }`}
                            >
                              {fan.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onCommand(device.id, {swing: !device.swing})}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      device.swing
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    Aleta: {device.swing ? 'Oscilando' : 'Fixa'}
                  </button>

                  <div className="flex items-center gap-1.5 min-w-0">
                    {device.protocol === 'Broadlink IR' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          onCommand(device.id, {irTest: `AC_${device.targetTemp}C_${device.mode}`})
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        IR
                      </button>
                    ) : (
                      <span className="font-mono text-xs text-slate-500 truncate dark:text-slate-400">
                        {device.endpoint}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteDevice(device.id)}
                      aria-label={`Remover ${device.name}`}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 shrink-0 dark:hover:bg-slate-800 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Adicionar Ar-Condicionado
              </h2>
              <button
                type="button"
                onClick={onCloseAddModal}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fechar modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome do aparelho
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Split Inverter Quarto"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cômodo
                  </label>
                  <input
                    type="text"
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Integração
                  </label>
                  <select
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as ClimateProtocol)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="Tuya LAN">Tuya LAN</option>
                    <option value="SmartThings API">SmartThings API</option>
                    <option value="Broadlink IR">Broadlink IR</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  IP / ID do dispositivo / Endpoint
                </label>
                <input
                  type="text"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Formato esperado: <span className="font-mono">{ENDPOINT_HINTS[protocol]}</span>
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCloseAddModal}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  Salvar Ar-Condicionado
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
