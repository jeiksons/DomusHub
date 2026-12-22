import {
  ArrowDown,
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Bookmark,
  Focus,
  Move,
  RotateCcw,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {useState} from 'react';
import type {CameraDevice, PtzAction, PtzPreset} from '../types/hub';

interface PtzPanelProps {
  camera: CameraDevice;
  digitalZoom: number;
  onChangeDigitalZoom: (zoom: number) => void;
  onResetDigitalPan: () => void;
  onSendPtz: (
    cameraId: string,
    payload: {action: PtzAction; speed?: number; presetId?: number; presetName?: string},
  ) => Promise<{ok?: boolean; error?: string; presets?: PtzPreset[]}>;
  onUpdatePtzPort: (cameraId: string, port: number) => void;
}

export function PtzPanel({
  camera,
  digitalZoom,
  onChangeDigitalZoom,
  onResetDigitalPan,
  onSendPtz,
  onUpdatePtzPort,
}: PtzPanelProps) {
  const [speed, setSpeed] = useState(4);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [presetIdDraft, setPresetIdDraft] = useState('1');
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [portDraft, setPortDraft] = useState(String(camera.ptzPort ?? 80));

  const presets = camera.ptzPresets ?? [];

  const sendAction = async (action: PtzAction, extra?: {presetId?: number; presetName?: string}) => {
    setErrorMsg(null);
    const res = await onSendPtz(camera.id, {action, speed, ...extra});
    if (res.ok) {
      if (action !== 'stop') {
        setStatusMsg(`Comando enviado: ${action}`);
      }
    } else if (res.error) {
      setErrorMsg(res.error);
    }
  };

  const handleHoldStart = (action: PtzAction) => () => {
    void sendAction(action);
  };

  const handleHoldStop = () => {
    void sendAction('stop');
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = Math.max(1, Math.min(255, Number(presetIdDraft) || 1));
    await sendAction('setPreset', {
      presetId: id,
      presetName: presetNameDraft.trim() || `Preset ${id}`,
    });
    setPresetNameDraft('');
  };

  const btnCls =
    'flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-100 transition-colors hover:bg-slate-700 active:bg-sky-600 select-none';

  return (
    <div className="flex h-full flex-col justify-between gap-4 bg-slate-900 p-4 text-slate-100">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-300">
            <Move className="h-3.5 w-3.5 text-sky-400" />
            Controle PTZ
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            Velocidade {speed}
          </span>
        </div>

        {/* D-Pad 8 direções */}
        <div className="mx-auto grid w-fit grid-cols-3 gap-1.5">
          <button
            type="button"
            onPointerDown={handleHoldStart('leftUp')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover diagonal superior esquerda"
            className={btnCls}
          >
            <ArrowUpLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('up')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover para cima"
            className={btnCls}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('rightUp')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover diagonal superior direita"
            className={btnCls}
          >
            <ArrowUpRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onPointerDown={handleHoldStart('left')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover para esquerda"
            className={btnCls}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleHoldStop}
            aria-label="Parar PTZ"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-700/60 bg-red-950/70 text-red-200 hover:bg-red-900"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('right')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover para direita"
            className={btnCls}
          >
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onPointerDown={handleHoldStart('leftDown')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover diagonal inferior esquerda"
            className={btnCls}
          >
            <ArrowDownLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('down')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover para baixo"
            className={btnCls}
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('rightDown')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            aria-label="Mover diagonal inferior direita"
            className={btnCls}
          >
            <ArrowDownRight className="h-4 w-4" />
          </button>
        </div>

        {/* Velocidade */}
        <div>
          <input
            type="range"
            min={1}
            max={8}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="Velocidade PTZ"
            className="w-full"
          />
        </div>

        {/* Zoom Óptico + Foco */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onPointerDown={handleHoldStart('zoomIn')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 py-1.5 text-xs font-medium hover:bg-slate-700"
          >
            <ZoomIn className="h-3.5 w-3.5" />
            Zoom +
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('zoomOut')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 py-1.5 text-xs font-medium hover:bg-slate-700"
          >
            <ZoomOut className="h-3.5 w-3.5" />
            Zoom -
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('focusNear')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 py-1.5 text-xs font-medium hover:bg-slate-700"
          >
            <Focus className="h-3.5 w-3.5" />
            Foco -
          </button>
          <button
            type="button"
            onPointerDown={handleHoldStart('focusFar')}
            onPointerUp={handleHoldStop}
            onPointerLeave={handleHoldStop}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 py-1.5 text-xs font-medium hover:bg-slate-700"
          >
            <Focus className="h-3.5 w-3.5" />
            Foco +
          </button>
        </div>

        {/* Zoom Digital (qualquer câmera) */}
        <div className="space-y-1.5 border-t border-slate-800 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Zoom Digital (local)</span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono tabular-nums text-sky-400">
                {digitalZoom.toFixed(1)}×
              </span>
              {digitalZoom > 1 && (
                <button
                  type="button"
                  onClick={onResetDigitalPan}
                  aria-label="Resetar zoom digital"
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={1}
            max={4}
            step={0.25}
            value={digitalZoom}
            onChange={(e) => onChangeDigitalZoom(Number(e.target.value))}
            aria-label="Zoom digital"
            className="w-full"
          />
          <p className="text-[11px] text-slate-400">
            Arraste a imagem quando estiver ampliada para navegar (Pan digital).
          </p>
        </div>

        {/* Presets */}
        <div className="space-y-2 border-t border-slate-800 pt-3">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
            <Bookmark className="h-3.5 w-3.5 text-amber-400" />
            Presets Posição
          </span>

          {presets.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => void sendAction('gotoPreset', {presetId: p.id})}
                  className="truncate rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-left text-xs hover:bg-slate-700"
                >
                  <span className="font-mono text-amber-400">{p.id}.</span> {p.name}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSavePreset} className="flex items-center gap-1.5">
            <input
              type="number"
              min={1}
              max={255}
              value={presetIdDraft}
              onChange={(e) => setPresetIdDraft(e.target.value)}
              aria-label="Número do preset"
              className="w-12 rounded-md border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-xs text-slate-100"
            />
            <input
              type="text"
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              placeholder="Nome do preset"
              className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            />
            <button
              type="submit"
              className="rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
            >
              Salvar
            </button>
          </form>
        </div>

        {/* Porta HTTP CGI */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
          <span className="text-slate-400">Porta HTTP PTZ</span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={1}
              max={65535}
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                const parsed = Math.max(1, Math.min(65535, Number(portDraft) || 80));
                onUpdatePtzPort(camera.id, parsed);
                setStatusMsg(`Porta HTTP salva: ${parsed}`);
              }}
              className="rounded-md border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800"
            >
              OK
            </button>
          </div>
        </div>
      </div>

      {/* Feedback */}
      <div className="space-y-1">
        {errorMsg && (
          <p className="rounded-lg border border-red-800/70 bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-200">
            {errorMsg}
          </p>
        )}
        {!errorMsg && statusMsg && (
          <p className="rounded-lg border border-emerald-800/60 bg-emerald-950/50 px-2.5 py-1.5 text-[11px] text-emerald-200">
            {statusMsg}
          </p>
        )}
      </div>
    </div>
  );
}
