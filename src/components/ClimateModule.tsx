import {
  Check,
  Cloud,
  Droplets,
  Fan,
  Loader2,
  Minus,
  Plus,
  Power,
  Radar,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Snowflake,
  Trash2,
  Wind,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {
  ClimateDevice,
  ClimateMode,
  ClimateProtocol,
  ClimateScanResponse,
  ClimateScanResult,
  FanSpeed,
  SmartThingsDeviceDetails,
  SmartThingsDevicesResponse,
  SmartThingsDiscoveredDevice,
  SmartThingsStatusResponse,
} from '../types/hub';
import {SmartThingsControlModal} from './SmartThingsControlModal';

interface ClimateModuleProps {
  devices: ClimateDevice[];
  busyIds: Record<string, boolean>;
  showAddModal: boolean;
  onOpenAddModal: () => void;
  onCloseAddModal: () => void;
  onCommand: (id: string, payload: Record<string, unknown>) => Promise<unknown>;
  onAddDevice: (payload: {
    name: string;
    room: string;
    protocol: ClimateProtocol;
    endpoint: string;
  }) => Promise<void>;
  onUpdateDevice?: (id: string, payload: {name?: string; room?: string}) => Promise<unknown>;
  onDeleteDevice: (id: string) => void;
  onGetSuggestedSubnet?: () => Promise<string>;
  onScanNetwork?: (subnet?: string) => Promise<ClimateScanResponse>;
  onGetSmartThingsStatus?: () => Promise<SmartThingsStatusResponse>;
  onFetchSmartThingsDevices?: (showAll?: boolean) => Promise<SmartThingsDevicesResponse>;
  onFetchSmartThingsDetails?: (deviceId: string) => Promise<SmartThingsDeviceDetails>;
  onSyncSmartThingsDevices?: () => Promise<{synced: number; total: number}>;
}

function extractSmartThingsUuid(endpoint: string): string | null {
  const match = String(endpoint || '').match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  return match ? match[1] : null;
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
  onUpdateDevice,
  onDeleteDevice,
  onGetSuggestedSubnet,
  onScanNetwork,
  onGetSmartThingsStatus,
  onFetchSmartThingsDevices,
  onFetchSmartThingsDetails,
  onSyncSmartThingsDevices,
}: ClimateModuleProps) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Quarto Hóspedes');
  const [protocol, setProtocol] = useState<ClimateProtocol>('Tuya LAN');
  const [endpoint, setEndpoint] = useState('192.168.1.56 · id=bf01a2c3');

  // LAN AC Scanner state
  const [showScanner, setShowScanner] = useState(false);
  const [subnetInput, setSubnetInput] = useState('192.168.0');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ClimateScanResponse | null>(null);

  // Samsung SmartThings API state
  const [showSmartThings, setShowSmartThings] = useState(false);
  const [stConfigured, setStConfigured] = useState<boolean | null>(null);
  const [stEnvPath, setStEnvPath] = useState<string>('');
  const [stTotalAccount, setStTotalAccount] = useState<number>(0);
  const [stShowingAll, setStShowingAll] = useState<boolean>(false);
  const [stLoading, setStLoading] = useState(false);
  const [stSyncing, setStSyncing] = useState(false);
  const [stError, setStError] = useState<string | null>(null);
  const [stSyncMessage, setStSyncMessage] = useState<string | null>(null);
  const [stDevices, setStDevices] = useState<SmartThingsDiscoveredDevice[]>([]);
  const [managedSt, setManagedSt] = useState<{deviceId: string; id: string} | null>(null);

  useEffect(() => {
    if (!showScanner || !onGetSuggestedSubnet) return;
    let cancelled = false;
    onGetSuggestedSubnet()
      .then((subnet) => {
        if (!cancelled && subnet && !subnet.startsWith('169.254.')) {
          setSubnetInput(subnet);
        }
      })
      .catch(() => {
        // keep default subnet
      });
    return () => {
      cancelled = true;
    };
  }, [onGetSuggestedSubnet, showScanner]);

  const handleRunScan = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!onScanNetwork || scanning) return;
    setScanning(true);
    setScanError(null);
    try {
      const res = await onScanNetwork(subnetInput.trim() || undefined);
      setScanResult(res);
      setSubnetInput(res.subnet);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Falha ao escanear a rede.');
    } finally {
      setScanning(false);
    }
  };

  const handleUseScanResult = (hit: ClimateScanResult) => {
    setName(hit.suggestedName);
    setProtocol(hit.protocol);
    setEndpoint(hit.endpoint);
    onOpenAddModal();
  };

  const loadSmartThingsDevices = async (showAll = false) => {
    if (!onGetSmartThingsStatus || !onFetchSmartThingsDevices) return;
    setStLoading(true);
    setStError(null);
    setStSyncMessage(null);
    try {
      const status = await onGetSmartThingsStatus();
      setStConfigured(status.configured);
      setStEnvPath(status.envPath || '~/domushub-app/.env');
      if (!status.configured) {
        setStDevices([]);
        setStTotalAccount(0);
        return;
      }
      const res = await onFetchSmartThingsDevices(showAll);
      setStDevices(res.devices);
      setStTotalAccount(res.totalAccountDevices ?? res.devices.length);
      setStShowingAll(Boolean(res.showingAll));
    } catch (err) {
      setStError(err instanceof Error ? err.message : 'Erro ao consultar SmartThings.');
    } finally {
      setStLoading(false);
    }
  };

  useEffect(() => {
    if (!showSmartThings) return;
    void loadSmartThingsDevices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSmartThings]);

  const handleSyncSmartThings = async () => {
    if (!onSyncSmartThingsDevices || stSyncing) return;
    setStSyncing(true);
    setStError(null);
    setStSyncMessage(null);
    try {
      const res = await onSyncSmartThingsDevices();
      setStSyncMessage(`${res.synced} de ${res.total} unidade(s) Samsung sincronizada(s).`);
    } catch (err) {
      setStError(err instanceof Error ? err.message : 'Erro ao sincronizar status Samsung.');
    } finally {
      setStSyncing(false);
    }
  };

  const handleUseSmartThingsDevice = (hit: SmartThingsDiscoveredDevice) => {
    setName(hit.label || hit.name || 'Ar-Condicionado Samsung');
    setProtocol('SmartThings API');
    setEndpoint(hit.endpoint);
    onOpenAddModal();
  };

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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Módulo Clima
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Controle local e em nuvem via SmartThings API, Tuya LAN e transmissores Broadlink IR.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {onFetchSmartThingsDevices && (
            <button
              type="button"
              onClick={() => {
                setShowSmartThings((prev) => {
                  const next = !prev;
                  if (next) setShowScanner(false);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showSmartThings
                  ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              Samsung / SmartThings
            </button>
          )}
          {onScanNetwork && (
            <button
              type="button"
              onClick={() => {
                setShowScanner((prev) => {
                  const next = !prev;
                  if (next) setShowSmartThings(false);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showScanner
                  ? 'border-sky-600 bg-sky-600 text-white hover:bg-sky-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Radar className="h-3.5 w-3.5" />
              Escanear Rede
            </button>
          )}
          <div className="text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
            {devices.filter((d) => d.power).length} de {devices.length} unidades ativas
          </div>
        </div>
      </div>

      {/* Integração Samsung / SmartThings API */}
      {showSmartThings && onFetchSmartThingsDevices && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Cloud className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Ar-Condicionado Samsung (SmartThings API)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Os modelos Samsung WindFree e Digital Inverter recentes são controlados via nuvem
                  oficial SmartThings (não abrem porta local).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {stConfigured && onSyncSmartThingsDevices && (
                <button
                  type="button"
                  disabled={stSyncing}
                  onClick={handleSyncSmartThings}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${stSyncing ? 'animate-spin' : ''}`} />
                  Sincronizar status
                </button>
              )}
              <button
                type="button"
                disabled={stLoading}
                onClick={() => void loadSmartThingsDevices(stShowingAll)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                {stLoading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Buscando...
                  </>
                ) : (
                  <>
                    <Cloud className="h-3.5 w-3.5" />
                    Buscar na conta
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowSmartThings(false)}
                aria-label="Fechar painel Samsung SmartThings"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="p-5 space-y-3">
            {stError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-300">
                <strong className="font-semibold">Falha na conexão com SmartThings:</strong>{' '}
                {stError}
              </div>
            )}

            {!stLoading && stConfigured === true && !stError && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  <strong className="font-semibold">Conectado ao SmartThings com sucesso.</strong>{' '}
                  {stDevices.length} ar-condicionado(s) listado(s)
                  {stTotalAccount > 0 ? ` (${stTotalAccount} dispositivo(s) no total na conta)` : ''}.
                </span>
              </div>
            )}

            {stSyncMessage && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                {stSyncMessage}
              </div>
            )}

            {stLoading && (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-600 dark:text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
                Consultando seus ar-condicionados no SmartThings...
              </div>
            )}

            {!stLoading && stConfigured === false && (
              <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="font-semibold">
                  Configure seu token SmartThings no servidor (apenas uma vez)
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-relaxed">
                  <li>
                    Acesse <span className="font-mono font-semibold">account.smartthings.com/tokens</span>,
                    faça login com sua conta Samsung e gere um <strong>Personal Access Token</strong>{' '}
                    marcando as permissões de dispositivos (<span className="font-mono">r:devices:*</span>,{' '}
                    <span className="font-mono">x:devices:*</span> e{' '}
                    <span className="font-mono">r:locations:*</span>).
                  </li>
                  <li>
                    No servidor Ubuntu, adicione no arquivo{' '}
                    <span className="font-mono font-semibold">{stEnvPath || '~/domushub-app/.env'}</span>:
                    <div className="mt-1 rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100">
                      SMARTTHINGS_TOKEN=seu_token_aqui
                    </div>
                  </li>
                  <li>
                    Reinicie o serviço:{' '}
                    <span className="font-mono">sudo systemctl restart domushub-app</span> e clique
                    em <strong>Buscar na conta</strong>.
                  </li>
                </ol>
                <p className="pt-1 text-[11px] text-amber-800 dark:text-amber-300">
                  Prefere cadastrar manualmente agora?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setProtocol('SmartThings API');
                      setEndpoint('st://device/');
                      setName('Ar-Condicionado Samsung');
                      onOpenAddModal();
                    }}
                    className="font-semibold underline"
                  >
                    Abrir cadastro Samsung manual
                  </button>
                </p>
              </div>
            )}

            {!stLoading && stConfigured === true && stDevices.length === 0 && !stError && (
              <div className="space-y-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                <p>
                  {stTotalAccount > 0
                    ? `O token funcionou (${stTotalAccount} dispositivo(s) encontrados na conta), mas nenhum foi classificado automaticamente como ar-condicionado.`
                    : 'Nenhum ar-condicionado foi retornado pela sua conta SmartThings. Confira se o aparelho aparece no app SmartThings e se o token tem permissão r:devices:*.'}
                </p>
                {stTotalAccount > 0 && !stShowingAll && (
                  <button
                    type="button"
                    onClick={() => void loadSmartThingsDevices(true)}
                    className="font-semibold text-indigo-700 underline dark:text-indigo-400"
                  >
                    Mostrar todos os {stTotalAccount} dispositivos da conta
                  </button>
                )}
              </div>
            )}

            {!stLoading && stConfigured === true && stDevices.length > 0 && !stShowingAll && stTotalAccount > stDevices.length && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  Mostrando {stDevices.length} ar-condicionado(s) de {stTotalAccount} dispositivo(s)
                  na conta SmartThings.
                </span>
                <button
                  type="button"
                  onClick={() => void loadSmartThingsDevices(true)}
                  className="font-medium text-indigo-700 hover:underline dark:text-indigo-400"
                >
                  Ver todos os {stTotalAccount}
                </button>
              </div>
            )}

            {!stLoading && stDevices.length > 0 && (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {stDevices.map((hit) => {
                  const alreadyRegistered =
                    hit.alreadyAdded || devices.some((d) => (d.endpoint || '').includes(hit.deviceId));
                  return (
                    <div
                      key={hit.deviceId}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {hit.label}
                          </span>
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                            Samsung SmartThings
                          </span>
                          {hit.model && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {hit.model}
                            </span>
                          )}
                        </div>
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          ID: {hit.deviceId}
                          {hit.status
                            ? ` · ${hit.status.power ? 'Ligado' : 'Desligado'}${
                                hit.status.targetTemp ? ` · Alvo ${hit.status.targetTemp}°C` : ''
                              }${
                                hit.status.ambientTemp !== undefined
                                  ? ` · Ambiente ${hit.status.ambientTemp}°C`
                                  : ''
                              }${
                                hit.status.humidity !== undefined ? ` · ${hit.status.humidity}% UR` : ''
                              }`
                            : ''}
                        </p>
                      </div>

                      <div className="shrink-0">
                        {alreadyRegistered ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                            <Check className="h-3.5 w-3.5" />
                            Já cadastrado
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleUseSmartThingsDevice(hit)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Adicionar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Scanner de Ar-Condicionados na Rede Local */}
      {showScanner && onScanNetwork && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Radar className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Buscar Ar-Condicionados na Rede Local
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Busca por Tuya (UDP 6666/6667 e TCP 6668), Midea/Springer/Carrier (6444/6445),
                  Samsung (2878/8888), Gree (UDP 7000), Broadlink IR (UDP 80) e SSDP/UPnP.
                </p>
              </div>
            </div>

            <form onSubmit={handleRunScan} className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950">
                <input
                  type="text"
                  value={subnetInput}
                  onChange={(e) => {
                    setSubnetInput(e.target.value);
                    if (scanError) setScanError(null);
                  }}
                  placeholder="192.168.0"
                  aria-label="Prefixo da sub-rede"
                  className="w-28 bg-transparent px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none dark:text-slate-100"
                />
                <span className="border-l border-slate-200 px-2 font-mono text-[11px] text-slate-400 dark:border-slate-700">
                  .0/24
                </span>
              </div>

              <button
                type="submit"
                disabled={scanning}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                {scanning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Escaneando...
                  </>
                ) : (
                  <>
                    <Radar className="h-3.5 w-3.5" />
                    Escanear agora
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowScanner(false)}
                aria-label="Fechar scanner"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </form>
          </div>

          <div className="p-5">
            {scanError && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-300">
                {scanError}
              </div>
            )}

            {!scanResult && !scanning && !scanError && (
              <p className="text-center text-xs text-slate-500 dark:text-slate-400">
                Confirme sua sub-rede acima (ex.: <span className="font-mono">192.168.0</span>) e
                clique em <strong>Escanear agora</strong> para descobrir aparelhos disponíveis.
              </p>
            )}

            {scanning && (
              <div className="flex flex-col items-center justify-center gap-1 py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-600 dark:text-sky-400" />
                  Verificando endereços e ouvindo anúncios em{' '}
                  <span className="font-mono">{subnetInput}.0/24</span>...
                </div>
                <span className="text-[11px] text-slate-400">
                  Aguarde cerca de 5 segundos para capturar transmissões Tuya, Midea, Gree,
                  Broadlink e SSDP.
                </span>
              </div>
            )}

            {scanResult && !scanning && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    {scanResult.found.length} dispositivo(s) encontrado(s) em {scanResult.subnet}.0/24
                    · {scanResult.durationMs} ms
                  </span>
                </div>

                {scanResult.found.length === 0 ? (
                  <div className="space-y-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                    <p>
                      Nenhum ar-condicionado ou controle IR respondeu nessa faixa de rede. Alguns
                      motivos comuns:
                    </p>
                    <ul className="list-disc space-y-1 pl-4 text-[11px]">
                      <li>
                        Modelos que operam <strong>apenas via nuvem</strong> (ex.: <strong>LG ThinQ</strong>,{' '}
                        <strong>Samsung WindFree mais novos</strong> e alguns Electrolux/TCL) não
                        abrem porta local para controle direto — use cadastro manual (SmartThings
                        API) ou um controle IR (Broadlink/Tuya).
                      </li>
                      <li>
                        Verifique se o servidor e o ar-condicionado estão na{' '}
                        <strong>mesma sub-rede</strong> (sem rede de visitantes ou isolamento de
                        clientes Wi-Fi / AP Isolation).
                      </li>
                    </ul>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {onFetchSmartThingsDevices && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowScanner(false);
                            setShowSmartThings(true);
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-indigo-700 underline dark:text-indigo-400"
                        >
                          <Cloud className="h-3.5 w-3.5" />
                          Conectar Samsung / SmartThings
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onOpenAddModal}
                        className="font-semibold text-slate-900 underline dark:text-slate-100"
                      >
                        Adicionar manualmente
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {scanResult.found.map((hit) => {
                      const alreadyRegistered =
                        hit.alreadyAdded || devices.some((d) => (d.endpoint || '').includes(hit.ip));
                      return (
                        <div
                          key={`${hit.ip}:${hit.port}`}
                          className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {hit.suggestedName}
                              </span>
                              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                                {hit.brand}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                {hit.ip}:{hit.port} · {hit.latencyMs} ms
                              </span>
                            </div>
                            {hit.mac && (
                              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                ID / MAC: {hit.mac}
                              </p>
                            )}
                            {hit.note && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {hit.note}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0">
                            {alreadyRegistered ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                                <Check className="h-3.5 w-3.5" />
                                Já cadastrado
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleUseScanResult(hit)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Adicionar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {devices.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Nenhum ar-condicionado cadastrado.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {onScanNetwork && (
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Radar className="h-3.5 w-3.5" />
                Escanear Rede
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar Ar-Condicionado
            </button>
          </div>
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
                    {device.protocol === 'SmartThings API' &&
                    onFetchSmartThingsDetails &&
                    extractSmartThingsUuid(device.endpoint) ? (
                      <button
                        type="button"
                        onClick={() => {
                          const uuid = extractSmartThingsUuid(device.endpoint);
                          if (uuid) setManagedSt({id: device.id, deviceId: uuid});
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-200 dark:hover:bg-indigo-950/80"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        SmartThings
                      </button>
                    ) : device.protocol === 'Broadlink IR' ? (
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

            {(onFetchSmartThingsDevices || onScanNetwork) && (
              <div className="mt-3 flex flex-wrap items-center gap-4">
                {onFetchSmartThingsDevices && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseAddModal();
                      setShowScanner(false);
                      setShowSmartThings(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-400"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    Buscar Samsung (SmartThings)
                  </button>
                )}
                {onScanNetwork && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseAddModal();
                      setShowSmartThings(false);
                      setShowScanner(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                  >
                    <Radar className="h-3.5 w-3.5" />
                    Procurar na rede local
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleCreate} className="mt-4 space-y-4">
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

      {managedSt && onFetchSmartThingsDetails && (() => {
        const target = devices.find((d) => d.id === managedSt.id);
        if (!target) return null;
        return (
          <SmartThingsControlModal
            device={target}
            deviceId={managedSt.deviceId}
            onClose={() => setManagedSt(null)}
            onFetchDetails={onFetchSmartThingsDetails}
            onSendCommand={onCommand}
            onUpdateDevice={async (id, payload) => {
              if (onUpdateDevice) await onUpdateDevice(id, payload);
            }}
          />
        );
      })()}
    </div>
  );
}
