import {Check, Copy, Download, FileText, Server} from 'lucide-react';
import {useState} from 'react';
import {PYTHON_FASTAPI_FILES} from '../data/pythonFastApiBundle';
import {generateServerGuidePdf} from '../utils/generateServerGuidePdf';

interface FastApiServerModuleProps {
  customServerUrl: string;
  onApplyServerUrl: (url: string) => void;
}

export function FastApiServerModule({
  customServerUrl,
  onApplyServerUrl,
}: FastApiServerModuleProps) {
  const [selectedPath, setSelectedPath] = useState<string>(PYTHON_FASTAPI_FILES[0].path);
  const [copied, setCopied] = useState(false);
  const [urlDraft, setUrlDraft] = useState(customServerUrl);
  const [pdfGenerated, setPdfGenerated] = useState(false);

  const activeFile =
    PYTHON_FASTAPI_FILES.find((f) => f.path === selectedPath) ?? PYTHON_FASTAPI_FILES[0];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeFile.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadFile = () => {
    const blob = new Blob([activeFile.code], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile.path.replace(/\//g, '_');
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPdf = () => {
    generateServerGuidePdf();
    setPdfGenerated(true);
    window.setTimeout(() => setPdfGenerated(false), 2500);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Servidor Central Local (Python — FastAPI)
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Código-fonte completo dos 5 módulos em Python FastAPI para execução em rede local
            (Core i5, Raspberry Pi ou Mini PC) e configuração de endpoint externo.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadPdf}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
        >
          {pdfGenerated ? (
            <Check className="h-4 w-4 text-emerald-400 dark:text-emerald-700" />
          ) : (
            <FileText className="h-4 w-4" />
          )}
          {pdfGenerated ? 'PDF baixado' : 'Baixar Guia em PDF'}
        </button>
      </div>

      {/* Conexão com Servidor Local */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-slate-700 dark:text-slate-300" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Destino da API HTTP REST & WebSocket
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Por padrão, a interface opera conectada ao servidor integrado em tempo real. Informe
              uma URL local (ex.: <span className="font-mono">http://192.168.1.10:8000</span>) caso
              esteja rodando o processo Python FastAPI na sua LAN.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onApplyServerUrl(urlDraft.trim());
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="Servidor integrado (atual)"
              aria-label="URL do servidor FastAPI"
              className="w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-100 dark:text-slate-900"
            >
              Aplicar Destino
            </button>
            {customServerUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  onApplyServerUrl('');
                }}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Usar Integrado
              </button>
            )}
          </form>
        </div>
      </section>

      {/* Navegador de Módulos Python */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-1.5 lg:col-span-4">
          {PYTHON_FASTAPI_FILES.map((file) => {
            const active = file.path === activeFile.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <p className="font-mono text-xs font-semibold">{file.path}</p>
                <p
                  className={`mt-1 text-xs ${
                    active
                      ? 'text-slate-300 dark:text-slate-700'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {file.title}
                </p>
              </button>
            );
          })}
        </div>

        <section className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-slate-100 lg:col-span-8 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold text-white">{activeFile.path}</p>
              <p className="mt-0.5 text-xs text-slate-400 truncate">{activeFile.description}</p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
              <button
                type="button"
                onClick={handleDownloadFile}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-white whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Baixar arquivo
              </button>
            </div>
          </div>

          <pre className="max-h-[540px] overflow-auto p-5 font-mono text-xs leading-relaxed text-slate-200">
            <code>{activeFile.code}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
