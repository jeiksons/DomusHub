import {Menu} from 'lucide-react';
import type {NavSection} from '../types/hub';

interface TopBarProps {
  activeSection: NavSection;
  onOpenMobileMenu: () => void;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  primaryActionDisabled?: boolean;
}

const SECTION_LABELS: Record<NavSection, string> = {
  overview: 'Visão Geral',
  climate: 'Módulo Clima',
  lighting: 'Iluminação e Tomadas',
  media: 'Mídia & TV',
  cameras: 'Câmeras RTSP',
  recordings: 'Gravações & Exportação',
  storage: 'Armazenamento & Loop',
  routines: 'Motor de Rotinas',
  fastapi: 'Servidor Python FastAPI',
};

export function TopBar({
  activeSection,
  onOpenMobileMenu,
  primaryActionLabel,
  onPrimaryAction,
  primaryActionDisabled = false,
}: TopBarProps) {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-8 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          aria-label="Abrir navegação"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Localização atual" className="flex items-center gap-2 text-sm truncate">
          <span className="text-slate-500 whitespace-nowrap dark:text-slate-400">
            Central Local
          </span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            /
          </span>
          <span className="font-medium text-slate-900 truncate dark:text-slate-100">
            {SECTION_LABELS[activeSection]}
          </span>
        </nav>
      </div>

      <button
        type="button"
        onClick={onPrimaryAction}
        disabled={primaryActionDisabled}
        className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
      >
        {primaryActionLabel}
      </button>
    </header>
  );
}
