import {
  Camera,
  Code2,
  HardDrive,
  Home,
  Lightbulb,
  Moon,
  Sun,
  Thermometer,
  Tv,
  Workflow,
  X,
} from 'lucide-react';
import type {ConnectionStatus} from '../hooks/useHubConnection';
import type {NavSection} from '../types/hub';
import {PWAInstallButton} from './PWAInstallButton';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  wsStatus: ConnectionStatus;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{id: NavSection; label: string; icon: typeof Home}> = [
  {id: 'overview', label: 'Visão Geral', icon: Home},
  {id: 'cameras', label: 'Câmeras RTSP', icon: Camera},
  {id: 'climate', label: 'Clima', icon: Thermometer},
  {id: 'lighting', label: 'Iluminação e Tomadas', icon: Lightbulb},
  {id: 'media', label: 'Mídia & TV', icon: Tv},
  {id: 'storage', label: 'Armazenamento', icon: HardDrive},
  {id: 'routines', label: 'Motor de Rotinas', icon: Workflow},
  {id: 'fastapi', label: 'Servidor FastAPI', icon: Code2},
];

export function Sidebar({
  activeSection,
  onSelectSection,
  wsStatus,
  theme,
  onToggleTheme,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const statusLabel =
    wsStatus === 'connected'
      ? 'WebSocket conectado'
      : wsStatus === 'connecting'
        ? 'Conectando WebSocket...'
        : 'Reconectando...';

  const statusColor =
    wsStatus === 'connected'
      ? 'bg-emerald-600'
      : wsStatus === 'connecting'
        ? 'bg-amber-600'
        : 'bg-red-600';

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-6 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              onSelectSection('overview');
              onCloseMobile();
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100"
          >
            DomusHub
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Fechar menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Módulos da Central">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
            <span className={`h-2 w-2 rounded-full shrink-0 ${statusColor}`} aria-hidden="true" />
            <span className="truncate">{statusLabel}</span>
          </div>

          <PWAInstallButton />

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>{theme === 'light' ? 'Tema Escuro' : 'Tema Claro'}</span>
            {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          </button>
        </div>
      </aside>
    </>
  );
}
