import {
  Camera,
  Check,
  Compass,
  Edit3,
  Film,
  ImagePlus,
  MapPin,
  Maximize2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {CameraDevice, EmapCameraPin, EmapFloor} from '../types/hub';

interface EmapPanelProps {
  emaps: EmapFloor[];
  cameras: CameraDevice[];
  liveBlobUrls: Record<string, string>;
  onCreateEmap: (name: string) => Promise<unknown>;
  onUpdateEmap: (id: string, payload: {name?: string; pins?: EmapCameraPin[]}) => Promise<unknown>;
  onDeleteEmap: (id: string) => Promise<unknown>;
  onUploadImage: (id: string, dataUrl: string) => Promise<unknown>;
  onDeleteImage: (id: string) => Promise<unknown>;
  onOpenFullscreen: (cameraId: string) => void;
  onViewRecordings?: (cameraId: string) => void;
}

function buildFovConePath(angleDeg: number, fovDeg: number, radius = 58): string {
  const half = (fovDeg / 2) * (Math.PI / 180);
  const center = angleDeg * (Math.PI / 180);
  const x1 = Math.cos(center - half) * radius;
  const y1 = Math.sin(center - half) * radius;
  const x2 = Math.cos(center + half) * radius;
  const y2 = Math.sin(center + half) * radius;
  const largeArc = fovDeg > 180 ? 1 : 0;
  return `M 0 0 L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
}

export function EmapPanel({
  emaps,
  cameras,
  liveBlobUrls,
  onCreateEmap,
  onUpdateEmap,
  onDeleteEmap,
  onUploadImage,
  onDeleteImage,
  onOpenFullscreen,
  onViewRecordings,
}: EmapPanelProps) {
  const [selectedMapId, setSelectedMapId] = useState<string>(emaps[0]?.id ?? '');
  const [editMode, setEditMode] = useState(false);
  const [selectedPinCamId, setSelectedPinCamId] = useState<string | null>(null);
  const [newMapName, setNewMapName] = useState('');
  const [showNewMapForm, setShowNewMapForm] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [draftPins, setDraftPins] = useState<EmapCameraPin[]>([]);
  const draggingCamRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeMap = emaps.find((m) => m.id === selectedMapId) ?? emaps[0] ?? null;

  useEffect(() => {
    if (activeMap && activeMap.id !== selectedMapId) {
      setSelectedMapId(activeMap.id);
    }
    setDraftPins(activeMap?.pins ?? []);
  }, [activeMap, selectedMapId]);

  const placedIds = new Set(draftPins.map((p) => p.cameraId));
  const unplacedCameras = cameras.filter((c) => !placedIds.has(c.id));
  const selectedCam = cameras.find((c) => c.id === selectedPinCamId) ?? null;
  const selectedPin = draftPins.find((p) => p.cameraId === selectedPinCamId) ?? null;

  const commitPins = async (nextPins: EmapCameraPin[]) => {
    if (!activeMap) return;
    setDraftPins(nextPins);
    await onUpdateEmap(activeMap.id, {pins: nextPins});
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode || !draggingCamRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(6, Math.min(94, ((e.clientY - rect.top) / rect.height) * 100));
    const targetId = draggingCamRef.current;
    setDraftPins((prev) =>
      prev.map((pin) =>
        pin.cameraId === targetId
          ? {...pin, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10}
          : pin,
      ),
    );
  };

  const handlePointerUp = () => {
    if (!draggingCamRef.current) return;
    draggingCamRef.current = null;
    if (activeMap) {
      void onUpdateEmap(activeMap.id, {pins: draftPins});
    }
  };

  const handleAddPin = (cameraId: string) => {
    const offset = (draftPins.length % 5) * 6;
    const nextPin: EmapCameraPin = {
      cameraId,
      x: 30 + offset,
      y: 35 + offset,
      angle: 90,
      fov: 65,
    };
    setSelectedPinCamId(cameraId);
    void commitPins([...draftPins, nextPin]);
  };

  const handleRemovePin = (cameraId: string) => {
    const next = draftPins.filter((p) => p.cameraId !== cameraId);
    if (selectedPinCamId === cameraId) setSelectedPinCamId(null);
    void commitPins(next);
  };

  const handleCreateMap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMapName.trim()) return;
    await onCreateEmap(newMapName.trim());
    setNewMapName('');
    setShowNewMapForm(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeMap) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setUploadError('Use uma imagem PNG, JPG ou WebP.');
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      setUploadError('A planta deve ter no máximo 7 MB.');
      return;
    }
    setUploadError(null);
    setUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result === 'string') {
          await onUploadImage(activeMap.id, reader.result);
        }
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Falha ao enviar planta.');
      } finally {
        setUploading(false);
      }
    };
    reader.onerror = () => {
      setUploadError('Não foi possível ler o arquivo selecionado.');
      setUploading(false);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      {/* Barra de seleção e ações do E-Map */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          {emaps.map((floor) => {
            const active = activeMap?.id === floor.id;
            return (
              <button
                key={floor.id}
                type="button"
                onClick={() => {
                  setSelectedMapId(floor.id);
                  setSelectedPinCamId(null);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {floor.name}
              </button>
            );
          })}

          {showNewMapForm ? (
            <form onSubmit={handleCreateMap} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newMapName}
                onChange={(e) => setNewMapName(e.target.value)}
                placeholder="Ex.: Pavimento Superior"
                className="w-40 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
              >
                Criar
              </button>
              <button
                type="button"
                onClick={() => setShowNewMapForm(false)}
                aria-label="Cancelar novo mapa"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setShowNewMapForm(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-400 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo Mapa
            </button>
          )}
        </div>

        {activeMap && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              {uploading ? 'Enviando...' : activeMap.imageUrl ? 'Trocar Planta' : 'Carregar Planta'}
            </button>
            <button
              type="button"
              onClick={() => setEditMode((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                editMode
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {editMode ? <Check className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
              {editMode ? 'Concluir Edição' : 'Editar Posições'}
            </button>
            {emaps.length > 1 && (
              <button
                type="button"
                onClick={() => void onDeleteEmap(activeMap.id)}
                aria-label={`Remover mapa ${activeMap.name}`}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-red-600 dark:border-slate-700 dark:text-slate-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {uploadError && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {uploadError}
        </p>
      )}

      {/* Área principal: Canvas E-Map + Painel lateral */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <div
            ref={canvasRef}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 select-none dark:border-slate-800 dark:bg-slate-950"
          >
            {activeMap?.imageUrl ? (
              <img
                src={activeMap.imageUrl}
                alt={`Planta baixa ${activeMap.name}`}
                draggable={false}
                className="h-full w-full object-contain"
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)',
                  backgroundSize: '36px 36px',
                }}
              >
                <div className="rounded-xl border border-slate-200/80 bg-white/80 px-5 py-3 text-center backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/80">
                  <MapPin className="mx-auto h-5 w-5 text-slate-400" />
                  <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                    Envie uma planta baixa (PNG/JPG/WebP) ou posicione as câmeras na grade
                  </p>
                </div>
              </div>
            )}

            {/* Pins das câmeras com cone de campo de visão (FOV) */}
            {draftPins.map((pin) => {
              const cam = cameras.find((c) => c.id === pin.cameraId);
              if (!cam) return null;
              const isSelected = selectedPinCamId === cam.id;
              const coneColor = cam.recording
                ? 'rgba(220, 38, 38, 0.24)'
                : cam.motionDetection
                  ? 'rgba(217, 119, 6, 0.22)'
                  : 'rgba(16, 185, 129, 0.22)';
              const coneStroke = cam.recording
                ? 'rgba(220, 38, 38, 0.6)'
                : cam.motionDetection
                  ? 'rgba(217, 119, 6, 0.55)'
                  : 'rgba(16, 185, 129, 0.55)';

              return (
                <div
                  key={pin.cameraId}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedPinCamId(cam.id);
                    if (editMode) {
                      draggingCamRef.current = cam.id;
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }
                  }}
                  style={{left: `${pin.x}%`, top: `${pin.y}%`}}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                    editMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  }`}
                >
                  {/* Cone FOV */}
                  <svg
                    viewBox="-70 -70 140 140"
                    className="pointer-events-none absolute left-1/2 top-1/2 h-36 w-36 -translate-x-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  >
                    <path
                      d={buildFovConePath(pin.angle, pin.fov, 60)}
                      fill={coneColor}
                      stroke={coneStroke}
                      strokeWidth="1.2"
                    />
                  </svg>

                  {/* Ícone da câmera */}
                  <div
                    className={`relative flex h-9 w-9 items-center justify-center rounded-full border-2 shadow-md transition-transform ${
                      isSelected ? 'scale-110 ring-4 ring-sky-500/30' : 'hover:scale-105'
                    } ${
                      cam.recording
                        ? 'border-white bg-red-600 text-white'
                        : cam.online
                          ? 'border-white bg-slate-900 text-white dark:bg-emerald-600'
                          : 'border-white bg-slate-400 text-white'
                    }`}
                  >
                    <Camera className="h-4 w-4" />
                  </div>
                  <span className="pointer-events-none absolute left-1/2 top-10 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/85 px-1.5 py-0.5 text-[11px] font-medium text-white shadow">
                    {cam.name}
                  </span>
                </div>
              );
            })}

            {activeMap?.imageUrl && editMode && (
              <button
                type="button"
                onClick={() => void onDeleteImage(activeMap.id)}
                className="absolute right-3 top-3 rounded-lg bg-slate-900/80 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-600"
              >
                Remover Planta
              </button>
            )}
          </div>
        </div>

        {/* Painel lateral: Prévia ao vivo OU propriedades do pino / câmeras fora do mapa */}
        <aside className="space-y-4 xl:col-span-4">
          {selectedCam && selectedPin ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedCam.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedCam.room} · {selectedCam.recording ? 'Gravando' : 'Ao vivo'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPinCamId(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Fechar detalhes da câmera"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="relative aspect-video overflow-hidden rounded-lg bg-slate-950">
                <img
                  src={liveBlobUrls[selectedCam.id] || selectedCam.imageUrl}
                  alt={selectedCam.name}
                  className="h-full w-full object-cover"
                />
              </div>

              {editMode ? (
                <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1">
                        <Compass className="h-3.5 w-3.5" />
                        Direção da lente
                      </span>
                      <span className="font-mono tabular-nums">{Math.round(selectedPin.angle)}°</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={355}
                      step={5}
                      value={selectedPin.angle}
                      onChange={(e) => {
                        const angle = Number(e.target.value);
                        void commitPins(
                          draftPins.map((p) =>
                            p.cameraId === selectedPin.cameraId ? {...p, angle} : p,
                          ),
                        );
                      }}
                      className="mt-1 w-full"
                    />
                  </div>
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                      <span>Abertura (FOV)</span>
                      <span className="font-mono tabular-nums">{Math.round(selectedPin.fov)}°</span>
                    </label>
                    <input
                      type="range"
                      min={25}
                      max={130}
                      step={5}
                      value={selectedPin.fov}
                      onChange={(e) => {
                        const fov = Number(e.target.value);
                        void commitPins(
                          draftPins.map((p) =>
                            p.cameraId === selectedPin.cameraId ? {...p, fov} : p,
                          ),
                        );
                      }}
                      className="mt-1 w-full"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemovePin(selectedPin.cameraId)}
                    className="w-full rounded-lg border border-red-200 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:hover:bg-red-950/40"
                  >
                    Remover deste mapa
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenFullscreen(selectedCam.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Abrir + PTZ
                  </button>
                  {onViewRecordings && (
                    <button
                      type="button"
                      onClick={() => onViewRecordings(selectedCam.id)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Film className="h-3.5 w-3.5" />
                      Playback
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              {editMode
                ? 'Arraste as câmeras no mapa para posicioná-las e clique em uma câmera para ajustar o ângulo de visão.'
                : 'Clique em qualquer câmera no mapa para abrir a visualização rápida e atalhos.'}
            </div>
          )}

          {/* Lista de câmeras não posicionadas */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Câmeras no Mapa ({draftPins.length}/{cameras.length})
            </h3>
            {unplacedCameras.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Todas as câmeras cadastradas já estão posicionadas neste mapa.
              </p>
            ) : (
              <div className="space-y-1.5">
                {unplacedCameras.map((cam) => (
                  <div
                    key={cam.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 dark:border-slate-800"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                        {cam.name}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {cam.room}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddPin(cam.id)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      + Adicionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
