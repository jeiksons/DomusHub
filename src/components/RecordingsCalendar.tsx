import {CalendarDays, ChevronLeft, ChevronRight} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import type {RecordingDaySummary} from '../types/hub';

interface RecordingsCalendarProps {
  selectedDate: string; // 'all' or 'YYYY-MM-DD'
  daySummary: Record<string, RecordingDaySummary>;
  motionCountsByDate: Record<string, number>;
  onSelectDate: (dateKey: string) => void;
}

const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function toDateKey(year: number, monthIdx: number, day: number): string {
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateKey(dateKey: string): {year: number; monthIdx: number} | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  if (!Number.isFinite(year) || monthIdx < 0 || monthIdx > 11) return null;
  return {year, monthIdx};
}

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function RecordingsCalendar({
  selectedDate,
  daySummary,
  motionCountsByDate,
  onSelectDate,
}: RecordingsCalendarProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = toDateKey(today.getFullYear(), today.getMonth(), today.getDate());

  const [viewYear, setViewYear] = useState<number>(() => {
    const parsed = parseDateKey(selectedDate);
    return parsed?.year ?? today.getFullYear();
  });
  const [viewMonthIdx, setViewMonthIdx] = useState<number>(() => {
    const parsed = parseDateKey(selectedDate);
    return parsed?.monthIdx ?? today.getMonth();
  });

  useEffect(() => {
    const parsed = parseDateKey(selectedDate);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonthIdx(parsed.monthIdx);
    }
  }, [selectedDate]);

  const handlePrevMonth = () => {
    if (viewMonthIdx === 0) {
      setViewYear((y) => y - 1);
      setViewMonthIdx(11);
    } else {
      setViewMonthIdx((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonthIdx === 11) {
      setViewYear((y) => y + 1);
      setViewMonthIdx(0);
    } else {
      setViewMonthIdx((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    setViewYear(today.getFullYear());
    setViewMonthIdx(today.getMonth());
    onSelectDate(todayKey);
  };

  const {cells, daysWithRecordings, daysWithMotion} = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonthIdx, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonthIdx + 1, 0).getDate();
    const list: Array<{day: number; dateKey: string} | null> = [];
    for (let i = 0; i < firstDay; i++) list.push(null);

    let withRec = 0;
    let withMot = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = toDateKey(viewYear, viewMonthIdx, d);
      const summary = daySummary[dateKey];
      const mot = motionCountsByDate[dateKey] ?? 0;
      if (summary && (summary.videoCount > 0 || summary.imageCount > 0)) withRec += 1;
      if (mot > 0) withMot += 1;
      list.push({day: d, dateKey});
    }
    return {cells: list, daysWithRecordings: withRec, daysWithMotion: withMot};
  }, [daySummary, motionCountsByDate, viewMonthIdx, viewYear]);

  const selectedSummary = selectedDate !== 'all' ? daySummary[selectedDate] : undefined;
  const selectedMotionCount = selectedDate !== 'all' ? motionCountsByDate[selectedDate] ?? 0 : 0;

  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-5">
      {/* Grade compacta */}
      <div className="w-full md:w-[288px] shrink-0 space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label="Mês anterior"
            className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            {MONTH_NAMES[viewMonthIdx]} {viewYear}
          </span>
          <button
            type="button"
            onClick={handleNextMonth}
            aria-label="Próximo mês"
            className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Cabeçalho dos dias da semana */}
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-slate-500 dark:text-slate-400">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="py-0.5">
              {wd.slice(0, 1)}
              <span className="hidden sm:inline">{wd.slice(1)}</span>
            </div>
          ))}
        </div>

        {/* Grade mensal compacta */}
        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, idx) => {
            if (!cell) {
              return <div key={`empty-${idx}`} className="h-8" />;
            }

            const {day, dateKey} = cell;
            const summary = daySummary[dateKey];
            const videoCount = summary?.videoCount ?? 0;
            const imageCount = summary?.imageCount ?? 0;
            const totalFiles = videoCount + imageCount;
            const motionCount = motionCountsByDate[dateKey] ?? 0;
            const hasVideo = videoCount > 0;
            const hasOnlyImages = !hasVideo && imageCount > 0;
            const hasMotion = motionCount > 0;
            const isSelected = selectedDate === dateKey;
            const isToday = dateKey === todayKey;

            let cellCls =
              'border-transparent bg-slate-50/70 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:bg-slate-900/40 dark:text-slate-600 dark:hover:bg-slate-800/70 dark:hover:text-slate-300';
            if (isSelected) {
              cellCls =
                'border-slate-900 bg-slate-900 text-white shadow-sm ring-1 ring-sky-400/60 dark:border-sky-400 dark:bg-sky-500 dark:text-white';
            } else if (hasVideo) {
              cellCls = hasMotion
                ? 'border-sky-300 bg-sky-100/90 text-sky-950 hover:bg-sky-200/80 dark:border-sky-700 dark:bg-sky-950/65 dark:text-sky-100 dark:hover:bg-sky-900/70'
                : 'border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100 dark:border-sky-800/80 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-950/70';
            } else if (hasOnlyImages) {
              cellCls =
                'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800/80 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70';
            } else if (hasMotion) {
              cellCls =
                'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70';
            }

            const titleParts = [`${day}/${String(viewMonthIdx + 1).padStart(2, '0')}/${viewYear}`];
            if (videoCount > 0) titleParts.push(`${videoCount} vídeo(s)`);
            if (imageCount > 0) titleParts.push(`${imageCount} snapshot(s)`);
            if (motionCount > 0) titleParts.push(`${motionCount} movimento(s)`);
            if (summary && summary.totalBytes > 0) {
              titleParts.push(formatCompactBytes(summary.totalBytes));
            }
            if (totalFiles === 0 && motionCount === 0) titleParts.push('Sem gravações');

            return (
              <button
                key={dateKey}
                type="button"
                onClick={() => onSelectDate(dateKey)}
                title={titleParts.join(' · ')}
                className={`relative flex h-8 flex-col items-center justify-center gap-0.5 rounded-md border px-0.5 transition-colors ${cellCls} ${
                  isToday && !isSelected ? 'ring-1 ring-slate-400 dark:ring-slate-500' : ''
                }`}
              >
                <span className="font-mono text-[11px] font-semibold leading-none tabular-nums">
                  {day}
                </span>

                {(hasVideo || hasOnlyImages || hasMotion) && (
                  <div className="flex items-center justify-center gap-0.5">
                    {hasVideo && (
                      <span
                        className={`h-1 w-1 rounded-full ${
                          isSelected ? 'bg-sky-300 dark:bg-white' : 'bg-sky-500'
                        }`}
                      />
                    )}
                    {hasOnlyImages && (
                      <span
                        className={`h-1 w-1 rounded-full ${
                          isSelected ? 'bg-emerald-300 dark:bg-white' : 'bg-emerald-500'
                        }`}
                      />
                    )}
                    {hasMotion && (
                      <span
                        className={`h-1 w-1 rounded-full ${
                          isSelected ? 'bg-amber-300' : 'bg-amber-500'
                        }`}
                      />
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Painel lateral compacto: ações, resumo e legenda */}
      <div className="flex flex-1 flex-col justify-between gap-2.5 md:pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleJumpToday}
            className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Hoje
          </button>
          {selectedDate !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectDate('all')}
              className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Todos os dias
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            <CalendarDays className="h-3.5 w-3.5" />
            {daysWithRecordings} dia(s) c/ gravação
            {daysWithMotion > 0 && (
              <span className="font-medium text-amber-600 dark:text-amber-400">
                · {daysWithMotion} c/ movimento
              </span>
            )}
          </span>
        </div>

        {selectedDate !== 'all' && (
          <div className="rounded-md border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {selectedDate.split('-').reverse().join('/')}
            </span>
            {' · '}
            {selectedSummary
              ? `${selectedSummary.videoCount} vídeo(s), ${selectedSummary.imageCount} snapshot(s)`
              : 'Sem arquivos salvos'}
            {selectedMotionCount > 0 ? ` · ${selectedMotionCount} movimento(s)` : ''}
            {selectedSummary && selectedSummary.totalBytes > 0
              ? ` · ${formatCompactBytes(selectedSummary.totalBytes)}`
              : ''}
          </div>
        )}

        {/* Legenda */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-sky-300 bg-sky-100 dark:border-sky-700 dark:bg-sky-900" />
            Com vídeo
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            Com movimento
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-emerald-300 bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-900" />
            Só snapshot
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-100 dark:bg-slate-800" />
            Sem gravação
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-900 dark:bg-sky-500" />
            Selecionado
          </span>
        </div>
      </div>
    </div>
  );
}
