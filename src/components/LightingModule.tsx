import {Lightbulb, Plug, Plus, Power, Trash2, X} from 'lucide-react';
import {useMemo, useState} from 'react';
import type {LightingDevice, LightingProtocol} from '../types/hub';

interface LightingModuleProps {
  devices: LightingDevice[];
  busyIds: Record<string, boolean>;
  showAddModal: boolean;
  onCloseAddModal: () => void;
  onOpenAddModal: () => void;
  onCommand: (id: string, payload: Record<string, unknown>) => void;
  onAddDevice: (payload: {
    name: string;
    room: string;
    kind: 'light' | 'outlet';
    protocol: LightingProtocol;
    endpoint: string;
    dimmable?: boolean;
  }) => Promise<void>;
  onDeleteDevice: (id: string) => void;
}

export function LightingModule({
  devices,
  busyIds,
  showAddModal,
  onCloseAddModal,
  onOpenAddModal,
  onCommand,
  onAddDevice,
  onDeleteDevice,
}: LightingModuleProps) {
  const [filterKind, setFilterKind] = useState<'all' | 'light' | 'outlet'>('all');
  const [roomFilter, setRoomFilter] = useState<string>('Todos');

  const [newName, setNewName] = useState('');
  const [newRoom, setNewRoom] = useState('Sala de Estar');
  const [newKind, setNewKind] = useState<'light' | 'outlet'>('light');
  const [newProtocol, setNewProtocol] = useState<LightingProtocol>('MQTT');
  const [newEndpoint, setNewEndpoint] = useState('esp32/sala/novo-ponto');
  const [newDimmable, setNewDimmable] = useState(true);

  const rooms = useMemo(
    () => ['Todos', ...Array.from(new Set(devices.map((d) => d.room)))],
    [devices],
  );

  const filteredDevices = useMemo(() => {
    return devices.filter((d) => {
      if (filterKind !== 'all' && d.kind !== filterKind) return false;
      if (roomFilter !== 'Todos' && d.room !== roomFilter) return false;
      return true;
    });
  }, [devices, filterKind, roomFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await onAddDevice({
      name: newName.trim(),
      room: newRoom.trim() || 'Sala de Estar',
      kind: newKind,
      protocol: newProtocol,
      endpoint: newEndpoint.trim() || 'esp32/local/relay',
      dimmable: newKind === 'light' ? newDimmable : false,
    });
    setNewName('');
    onCloseAddModal();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Iluminação e Tomadas
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Dispositivos locais via Tuya LAN, MQTT, Tasmota HTTP e nós ESP32 com medição de carga.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                {id: 'all', label: 'Todos'},
                {id: 'light', label: 'Iluminação'},
                {id: 'outlet', label: 'Tomadas'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filterKind === tab.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
            aria-label="Filtrar por cômodo"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {rooms.map((room) => (
              <option key={room} value={room}>
                {room}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filteredDevices.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Nenhum dispositivo encontrado neste filtro.
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Altere o cômodo selecionado ou cadastre um novo nó MQTT, Tasmota, ESP32 ou Tuya LAN.
          </p>
          <button
            type="button"
            onClick={onOpenAddModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar Dispositivo
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredDevices.map((device) => {
            const isBusy = Boolean(busyIds[device.id]);
            const Icon = device.kind === 'light' ? Lightbulb : Plug;
            return (
              <article
                key={device.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                          device.power
                            ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700/50 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-display text-base font-semibold text-slate-900 truncate dark:text-slate-100">
                          {device.name}
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500 truncate dark:text-slate-400">
                          {device.room} · {device.protocol}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onCommand(device.id, {power: !device.power})}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        device.power
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Power className="h-3 w-3" />
                      {device.power ? 'Ligado' : 'Desligado'}
                    </button>
                  </div>

                  {device.kind === 'light' && device.dimmable && (
                    <div className="mt-5 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">Intensidade</span>
                          <span className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                            {device.brightness ?? 100}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={100}
                          value={device.brightness ?? 100}
                          onChange={(e) =>
                            onCommand(device.id, {
                              power: true,
                              brightness: Number(e.target.value),
                            })
                          }
                          aria-label={`Intensidade de ${device.name}`}
                          className="mt-2 w-full accent-slate-900 dark:accent-slate-100"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">
                            Temperatura de cor
                          </span>
                          <span className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                            {device.colorTemp ?? 4000}K
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2700}
                          max={6500}
                          step={100}
                          value={device.colorTemp ?? 4000}
                          onChange={(e) =>
                            onCommand(device.id, {
                              power: true,
                              colorTemp: Number(e.target.value),
                            })
                          }
                          aria-label={`Temperatura de cor de ${device.name}`}
                          className="mt-2 w-full accent-amber-600"
                        />
                      </div>
                    </div>
                  )}

                  {device.kind === 'outlet' && (
                    <div className="mt-5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                      <div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">Potência</span>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {(device.powerWatts ?? 0).toFixed(1)} W
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">Tensão</span>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {(device.voltage ?? 127).toFixed(0)} V
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">Corrente</span>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {(device.currentAmps ?? 0).toFixed(2)} A
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <span className="font-mono text-xs text-slate-500 truncate dark:text-slate-400">
                    {device.endpoint}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteDevice(device.id)}
                    aria-label={`Remover ${device.name}`}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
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
                Registrar Dispositivo Local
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
                  Nome do dispositivo
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex.: Abajur Escritório"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cômodo
                  </label>
                  <input
                    type="text"
                    value={newRoom}
                    onChange={(e) => setNewRoom(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tipo
                  </label>
                  <select
                    value={newKind}
                    onChange={(e) => setNewKind(e.target.value as 'light' | 'outlet')}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="light">Iluminação</option>
                    <option value="outlet">Tomada Inteligente</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Protocolo
                  </label>
                  <select
                    value={newProtocol}
                    onChange={(e) => setNewProtocol(e.target.value as LightingProtocol)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="MQTT">MQTT</option>
                    <option value="Tuya LAN">Tuya LAN</option>
                    <option value="Tasmota">Tasmota</option>
                    <option value="ESP32">ESP32</option>
                  </select>
                </div>
                {newKind === 'light' && (
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={newDimmable}
                        onChange={(e) => setNewDimmable(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Suporta dimerização
                    </label>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tópico MQTT / IP Local / Endpoint
                </label>
                <input
                  type="text"
                  value={newEndpoint}
                  onChange={(e) => setNewEndpoint(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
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
                  Salvar Dispositivo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
