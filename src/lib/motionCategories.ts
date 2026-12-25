import type {MotionCategory} from '../types/hub';

export const MOTION_CATEGORY_ORDER: MotionCategory[] = [
  'person',
  'car',
  'bicycle',
  'motorcycle',
  'animal',
  'other',
];

export const MOTION_CATEGORY_META: Record<
  MotionCategory,
  {
    label: string;
    pluralLabel: string;
    badgeCls: string;
    chipActiveCls: string;
    chipIdleCls: string;
  }
> = {
  person: {
    label: 'Pessoa',
    pluralLabel: 'Pessoas',
    badgeCls: 'bg-indigo-600/90 text-white border-indigo-400/50',
    chipActiveCls:
      'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500',
    chipIdleCls:
      'border-indigo-200 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-900/70 dark:bg-indigo-950/35 dark:text-indigo-200 dark:hover:bg-indigo-950/60',
  },
  car: {
    label: 'Carro',
    pluralLabel: 'Carros',
    badgeCls: 'bg-sky-600/90 text-white border-sky-400/50',
    chipActiveCls: 'border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500',
    chipIdleCls:
      'border-sky-200 bg-sky-50/70 text-sky-800 hover:bg-sky-100 dark:border-sky-900/70 dark:bg-sky-950/35 dark:text-sky-200 dark:hover:bg-sky-950/60',
  },
  bicycle: {
    label: 'Bicicleta',
    pluralLabel: 'Bicicletas',
    badgeCls: 'bg-teal-600/90 text-white border-teal-400/50',
    chipActiveCls: 'border-teal-600 bg-teal-600 text-white dark:border-teal-500 dark:bg-teal-500',
    chipIdleCls:
      'border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-900/70 dark:bg-teal-950/35 dark:text-teal-200 dark:hover:bg-teal-950/60',
  },
  motorcycle: {
    label: 'Moto',
    pluralLabel: 'Motos',
    badgeCls: 'bg-orange-600/90 text-white border-orange-400/50',
    chipActiveCls:
      'border-orange-600 bg-orange-600 text-white dark:border-orange-500 dark:bg-orange-500',
    chipIdleCls:
      'border-orange-200 bg-orange-50/70 text-orange-800 hover:bg-orange-100 dark:border-orange-900/70 dark:bg-orange-950/35 dark:text-orange-200 dark:hover:bg-orange-950/60',
  },
  animal: {
    label: 'Animal',
    pluralLabel: 'Animais',
    badgeCls: 'bg-amber-600/90 text-white border-amber-400/50',
    chipActiveCls:
      'border-amber-600 bg-amber-600 text-white dark:border-amber-500 dark:bg-amber-500',
    chipIdleCls:
      'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200 dark:hover:bg-amber-950/60',
  },
  other: {
    label: 'Outro',
    pluralLabel: 'Outros',
    badgeCls: 'bg-slate-700/90 text-white border-slate-500/50',
    chipActiveCls:
      'border-slate-700 bg-slate-700 text-white dark:border-slate-500 dark:bg-slate-600',
    chipIdleCls:
      'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800',
  },
};

export function isMotionCategory(value: unknown): value is MotionCategory {
  return (
    value === 'person' ||
    value === 'car' ||
    value === 'bicycle' ||
    value === 'motorcycle' ||
    value === 'animal' ||
    value === 'other'
  );
}
