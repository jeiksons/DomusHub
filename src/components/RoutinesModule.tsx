import {Clock, Download, FileJson, Play, Plus, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import type {HubState, RoutineAction, RoutineRule, RoutineTriggerType} from '../types/hub';

interface RoutinesModuleProps {
  state: HubState;
  busyIds: Record<string, boolean>;
  showCreateModal: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
  onCreateRoutine: (payload: Omit<RoutineRule, 'id' | 'lastRunAt' | 'runCount'>) => Promise<void>;
  onUpdateRoutine: (id: string, payload: Partial<RoutineRule>) => void;
  onDeleteRoutine: (id: string) => void;
  onRunRoutine: (id: string) => void;
}

const WEEK_DAYS = [
  {id: 'seg', label: 'Seg'},
  {id: 'ter', label: 'Ter'},
  {id: 'qua', label: 'Qua'},
  {id: 'qui', label: 'Qui'},
  {id: 'sex', label: 'Sex'},
  {id: 'sab', label: 'Sáb'},
  {id: 'dom', label: 'Dom'},
];

export function RoutinesModule({
  state,
  busyIds,
  showCreateModal,
  onOpenCreateModal,
  onCloseCreateModal,
  onCreateRoutine,
  onUpdateRoutine,
  onDeleteRoutine,
  onRunRoutine,
}: RoutinesModuleProps) {
  const [showJsonInspector, setShowJsonInspector] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState<RoutineTriggerType>('cron');
  const [cronTime, setCronTime] = useState('19:30');
  const [days, setDays] = useState<string[]>(['seg', 'ter', 'qua', 'qui', 'sex']);
  const [selectedDeviceKey, setSelectedDeviceKey] = useState<string>(
    `lighting:${state.lighting[0]?.id ?? ''}`,
  );
  const [actionPower, setActionPower] = useState<boolean>(true);
  const [draftActions, setDraftActions] = useState<RoutineAction[]>([]);

  const deviceOptions = [
    ...state.lighting.map((d) => ({
      key: `lighting:${d.id}`,
      module: 'lighting' as const,
      id: d.id,
      name: `${d.name} (${d.room})`,
    })),
    ...state.climate.map((d) => ({
      key: `climate:${d.id}`,
      module: 'climate' as const,
      id: d.id,
      name: `${d.name} (${d.room})`,
    })),
    ...state.media.map((d) => ({
      key: `media:${d.id}`,
      module: 'media' as const,
      id: d.id,
      name: `${d.name} (${d.room})`,
    })),
  ];

  const toggleDay = (dayId: string) => {
    setDays((prev) =>
      prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId],
    );
  };

  const addDraftAction = () => {
    const found = deviceOptions.find((opt) => opt.key === selectedDeviceKey);
    if (!found) return;
    const action: RoutineAction = {
      id: `act-${Date.now().toString(36)}`,
      module: found.module,
      deviceId: found.id,
      deviceName: found.name,
      commandLabel: actionPower ? 'Ligar dispositivo' : 'Desligar dispositivo',
      payload: {power: actionPower},
    };
    setDraftActions((prev) => [...prev, action]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const finalActions =
      draftActions.length > 0
        ? draftActions
        : (() => {
            const found = deviceOptions.find((opt) => opt.key === selectedDeviceKey);
            if (!found) return [];
            return [
              {
                id: `act-${Date.now().toString(36)}`,
                module: found.module,
                deviceId: found.id,
                deviceName: found.name,
                commandLabel: actionPower ? 'Ligar dispositivo' : 'Desligar dispositivo',
                payload: {power: actionPower},
              },
            ];
          })();

    await onCreateRoutine({
      name: name.trim(),
      description: description.trim() || 'Regra local automatizada',
      enabled: true,
      triggerType,
      cronTime,
      days,
      actions: finalActions,
    });
    setName('');
    setDescription('');
    setDraftActions([]);
    onCloseCreateModal();
  };

  const handleDownloadRulesJson = () => {
    const blob = new Blob([JSON.stringify(state.routines, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rules.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Motor de Rotinas
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Agendamentos estilo APScheduler persistidos em{' '}
            <span className="font-mono text-xs">data/rules.json</span> e executados pelo servidor
            central.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowJsonInspector((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileJson className="h-3.5 w-3.5" />
            {showJsonInspector ? 'Ocultar rules.json' : 'Inspecionar rules.json'}
          </button>

          <button
            type="button"
            onClick={handleDownloadRulesJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar rules.json
          </button>
        </div>
      </div>

      {showJsonInspector && (
        <section className="rounded-xl border border-slate-200 bg-slate-950 p-5 text-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <span className="font-mono text-xs text-slate-400">data/rules.json</span>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {state.routines.length} regras
            </span>
          </div>
          <pre className="mt-3 max-h-80 overflow-auto font-mono text-xs leading-relaxed text-emerald-300">
            {JSON.stringify(state.routines, null, 2)}
          </pre>
        </section>
      )}

      {state.routines.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Nenhuma rotina cadastrada em rules.json.
          </p>
          <button
            type="button"
            onClick={onOpenCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
            Criar Primeira Rotina
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {state.routines.map((routine) => {
            const isBusy = Boolean(busyIds[routine.id]);
            return (
              <article
                key={routine.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {routine.name}
                      </h2>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {routine.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onUpdateRoutine(routine.id, {enabled: !routine.enabled})}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        routine.enabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {routine.enabled ? 'Ativa' : 'Pausada'}
                    </button>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="h-3.5 w-3.5" />
                      {routine.triggerType === 'cron'
                        ? `Cron ${routine.cronTime}`
                        : 'Acionamento Manual'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {routine.days.length === 7
                        ? 'Todos os dias'
                        : routine.days.join(', ').toUpperCase()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{routine.runCount} execuções</span>
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Sequência de ações
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {routine.actions.map((act) => (
                        <li
                          key={act.id}
                          className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300"
                        >
                          <span className="truncate font-medium">{act.deviceName}</span>
                          <span className="font-mono text-slate-500 shrink-0 dark:text-slate-400">
                            {act.commandLabel}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {routine.lastRunAt
                      ? `Última: ${new Date(routine.lastRunAt).toLocaleTimeString('pt-BR')}`
                      : 'Aguardando próximo ciclo'}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onDeleteRoutine(routine.id)}
                      aria-label={`Excluir rotina ${routine.name}`}
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRunRoutine(routine.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
                    >
                      <Play className="h-3 w-3" />
                      Executar Agora
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Nova Rotina Local (rules.json)
              </h2>
              <button
                type="button"
                onClick={onCloseCreateModal}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fechar modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome da rotina
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Chegada em Casa"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Descrição
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Aciona luzes da sala e climatização"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tipo de gatilho
                  </label>
                  <select
                    value={triggerType}
                    onChange={(e) => setTriggerType(e.target.value as RoutineTriggerType)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="cron">Agendamento Cron</option>
                    <option value="manual">Disparo Manual</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Horário
                  </label>
                  <input
                    type="time"
                    value={cronTime}
                    onChange={(e) => setCronTime(e.target.value)}
                    disabled={triggerType !== 'cron'}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dias da semana
                </span>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {WEEK_DAYS.map((d) => {
                    const active = days.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => toggleDay(d.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                            : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Adicionar ação aos módulos
                </span>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={selectedDeviceKey}
                    onChange={(e) => setSelectedDeviceKey(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {deviceOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={actionPower ? 'on' : 'off'}
                    onChange={(e) => setActionPower(e.target.value === 'on')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="on">Ligar</option>
                    <option value="off">Desligar</option>
                  </select>

                  <button
                    type="button"
                    onClick={addDraftAction}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Incluir
                  </button>
                </div>

                {draftActions.length > 0 && (
                  <ul className="mt-3 space-y-1">
                    {draftActions.map((act) => (
                      <li
                        key={act.id}
                        className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300"
                      >
                        <span>{act.deviceName}</span>
                        <span className="font-mono text-slate-500">{act.commandLabel}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCloseCreateModal}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  Salvar Rotina
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
