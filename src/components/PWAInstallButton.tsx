import {Download, Share, Smartphone, X} from 'lucide-react';
import {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({compact = false}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const isSecureContext =
    typeof window !== 'undefined' ? window.isSecureContext : true;

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  const label = isInstallable
    ? 'Instalar App'
    : isIOS
      ? 'Instalar no iPhone'
      : 'Instalar no Celular';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          compact
            ? 'inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap shrink-0 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70'
            : 'flex w-full items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70'
        }
      >
        <span className="inline-flex items-center gap-2 truncate">
          {isInstallable ? (
            <Download className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate">{label}</span>
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  {isIOS ? 'Instalar no iPhone / iPad' : 'Instalar o DomusHub'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Use o DomusHub em tela cheia direto da tela inicial.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Fechar instruções"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    1
                  </span>
                  <span>
                    Abra este endereço no <strong>Safari</strong> e toque no ícone{' '}
                    <Share className="inline h-3.5 w-3.5 align-text-bottom text-indigo-600 dark:text-indigo-400" />{' '}
                    <strong>Compartilhar</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    2
                  </span>
                  <span>
                    Role para baixo e toque em <strong>Adicionar à Tela de Início</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    3
                  </span>
                  <span>Confirme em <strong>Adicionar</strong>.</span>
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-xs text-slate-700 dark:text-slate-300">
                <ol className="space-y-2">
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      1
                    </span>
                    <span>
                      Toque no menu <strong>⋮</strong> do navegador (Chrome / Edge).
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      2
                    </span>
                    <span>
                      Selecione <strong>Instalar app</strong> ou{' '}
                      <strong>Adicionar à tela inicial</strong>.
                    </span>
                  </li>
                </ol>
                {!isSecureContext && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
                    Você está acessando por <strong>HTTP local</strong>. Para instalação automática
                    com botão direto e acesso fora de casa (4G/5G), use{' '}
                    <strong>Tailscale Serve (HTTPS)</strong>.
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-slate-900 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}
