import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  Play,
  RefreshCw,
} from "lucide-react";
import { getOllamaStatus, pullOllamaModel, startOllama, type OllamaStatus } from "../services/ollama";
import {
  getOllamaCompact,
  getOllamaThink,
  OLLAMA_DEFAULT_MODEL,
  OLLAMA_MODELS,
  setOllamaCompact,
  setOllamaThink,
} from "../services/providerTransport";

interface OllamaPanelProps {
  apiBase: string;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  onModelsChanged?: (models: string[]) => void;
  onTestConnection?: () => void;
  testing?: boolean;
}

const isModelInstalled = (installed: string[], target: string): boolean =>
  installed.some((name) => name === target || name.startsWith(`${target}:`) || `${name}:latest` === target);

export const OllamaPanel: React.FC<OllamaPanelProps> = ({
  apiBase,
  selectedModel,
  onSelectModel,
  onModelsChanged,
  onTestConnection,
  testing = false,
}) => {
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [pulling, setPulling] = useState<string | null>(null);
  const [pullLine, setPullLine] = useState("");
  const [copiedModel, setCopiedModel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fastMode, setFastMode] = useState(() => !getOllamaThink());
  const [compactMode, setCompactMode] = useState(() => getOllamaCompact());

  const refresh = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const next = await getOllamaStatus(apiBase);
      setStatus(next);
      onModelsChanged?.(next.models.map((m) => m.name));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check Ollama status.");
    } finally {
      setChecking(false);
    }
  }, [apiBase, onModelsChanged]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleStart = async () => {
    setStarting(true);
    setError(null);
    try {
      const next = await startOllama();
      setStatus(next);
      onModelsChanged?.(next.models.map((m) => m.name));
      if (next.error) setError(next.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start Ollama.");
    } finally {
      setStarting(false);
    }
  };

  const handlePull = async (model: string) => {
    setPulling(model);
    setPullLine("Starting download…");
    setError(null);
    try {
      await pullOllamaModel(model, (ev) => {
        if (ev.line) setPullLine(ev.line);
      });
      await refresh();
      onSelectModel(model);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to download ${model}.`);
    } finally {
      setPulling(null);
      setPullLine("");
    }
  };

  const handleCopyCommand = async (model: string) => {
    try {
      await navigator.clipboard.writeText(`ollama pull ${model}`);
      setCopiedModel(model);
      setTimeout(() => setCopiedModel(null), 2000);
    } catch {
      /* Clipboard optional. */
    }
  };

  const installedNames = status?.models.map((m) => m.name) || [];

  return (
    <div className="space-y-3.5">
      {/* Status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-line bg-raised/60">
        <div className="flex items-center gap-2 min-w-0">
          {status?.running ? (
            <CheckCircle2 size={16} className="shrink-0 text-[var(--workspace-success)]" />
          ) : (
            <AlertTriangle size={16} className="shrink-0 text-amber-500" />
          )}
          <div className="min-w-0 text-xs">
            <span className="font-medium text-ink">
              {checking && !status
                ? "Checking local Ollama…"
                : status?.running
                  ? "Ollama is running"
                  : status?.installed
                    ? "Ollama is installed (not running)"
                    : status?.desktopSupported
                      ? "Ollama not found"
                      : "Ollama not reachable"}
            </span>
            <span className="text-muted ml-2">
              {status?.running
                ? `${installedNames.length} model${installedNames.length === 1 ? "" : "s"} installed${status.version ? ` · ${status.version}` : ""}`
                : "Free, private & offline · no API key needed"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {status?.installed && !status.running && status.desktopSupported && (
            <button
              type="button"
              onClick={handleStart}
              disabled={starting}
              className="settings-btn-primary"
            >
              {starting ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
              <span>{starting ? "Starting…" : "Start Ollama"}</span>
            </button>
          )}
          {!status?.installed && !status?.running && (
            <a
              href="https://ollama.com/download"
              target="_blank"
              rel="noreferrer"
              className="settings-btn"
            >
              <span>Install Ollama</span>
              <ExternalLink size={13} />
            </a>
          )}
          <button
            type="button"
            onClick={refresh}
            disabled={checking || Boolean(pulling)}
            className="settings-btn"
          >
            <RefreshCw size={13} className={checking ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          {status?.running && onTestConnection && (
            <button
              type="button"
              onClick={onTestConnection}
              disabled={testing}
              className="settings-btn"
            >
              {testing ? <RefreshCw size={13} className="animate-spin" /> : "Test connection"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl text-xs flex items-center gap-2 border bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/50"
        >
          <AlertTriangle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Installed models quick-pick */}
      {installedNames.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-secondary flex items-center gap-1.5">
            <HardDrive size={13} />
            <span>Installed on this Mac</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {status!.models.map((m) => {
              const active = selectedModel === m.name;
              return (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => onSelectModel(m.name)}
                  className={`text-xs font-mono px-2.5 py-1 rounded-lg border transition-colors ${
                    active
                      ? "bg-tint border-[var(--workspace-accent)] text-ink font-medium"
                      : "border-line text-secondary hover:bg-raised hover:text-ink"
                  }`}
                >
                  {m.name}
                  {m.size ? <span className="text-muted ml-1.5 font-sans">{m.size}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Speed & Quality tuning */}
      <div className="p-3 rounded-xl border border-line bg-raised/40 space-y-2.5">
        <p className="text-xs font-medium text-ink">Speed &amp; Quality (Apple Silicon tuned)</p>
        <label className="flex items-start gap-2.5 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={fastMode}
            onChange={(e) => {
              const nextFast = e.target.checked;
              setFastMode(nextFast);
              setOllamaThink(!nextFast);
            }}
            className="mt-0.5"
          />
          <span>
            <strong className="text-ink font-medium">Fast replies (skip hidden thinking)</strong>
            <span className="block text-muted mt-0.5">
              Up to 8–9× faster on Gemma 4 (~1.2s vs ~10s). Turn off when you want deeper step-by-step reasoning.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={compactMode}
            onChange={(e) => {
              const nextCompact = e.target.checked;
              setCompactMode(nextCompact);
              setOllamaCompact(nextCompact);
            }}
            className="mt-0.5"
          />
          <span>
            <strong className="text-ink font-medium">Compact prompt &amp; on-demand tools</strong>
            <span className="block text-muted mt-0.5">
              Shrinks each turn from ~10K to ~2K tokens for faster first word and sharper tool calling. Extra tools load automatically via <code className="font-mono">load_tools</code>.
            </span>
          </span>
        </label>
        <p className="text-[11px] text-muted pt-1 border-t border-line/60">
          When Synapse starts Ollama, it enables Flash Attention, <code className="font-mono">q8_0</code> KV cache, <code className="font-mono">16K</code> context (prevents 4K truncation), single-slot RAM protection, and <code className="font-mono">10m</code> keep-alive.
        </p>
      </div>

      {/* Recommended multimodal models */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-secondary">
          Recommended multimodal models (vision + tools)
        </p>
        <div className="space-y-2">
          {OLLAMA_MODELS.map((m) => {
            const installed = isModelInstalled(installedNames, m.id);
            const active = selectedModel === m.id;
            const isPulling = pulling === m.id;
            return (
              <div
                key={m.id}
                className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2.5 transition-colors ${
                  active ? "border-[var(--workspace-accent)] bg-tint/40" : "border-line"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink">{m.name}</span>
                    <code className="text-[11px] font-mono text-muted">{m.id}</code>
                    <span className="text-[11px] text-muted">{m.size}</span>
                    {m.id === OLLAMA_DEFAULT_MODEL && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-raised border border-line text-secondary">
                        Best for 16 GB Mac
                      </span>
                    )}
                    {installed && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-raised border border-line text-[var(--workspace-success)]">
                        Installed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted mt-0.5">{m.desc}</p>
                  {isPulling && pullLine && (
                    <p className="text-[11px] font-mono text-secondary mt-1.5 truncate" title={pullLine}>
                      {pullLine}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {installed ? (
                    <button
                      type="button"
                      onClick={() => onSelectModel(m.id)}
                      className={active ? "settings-btn-primary" : "settings-btn"}
                    >
                      {active ? <Check size={13} /> : null}
                      <span>{active ? "Selected" : "Use model"}</span>
                    </button>
                  ) : status?.desktopSupported && status.installed ? (
                    <button
                      type="button"
                      onClick={() => handlePull(m.id)}
                      disabled={Boolean(pulling)}
                      className="settings-btn-primary"
                    >
                      {isPulling ? <RefreshCw size={13} className="animate-spin" /> : <Download size={13} />}
                      <span>{isPulling ? "Downloading…" : "Download"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleCopyCommand(m.id)}
                      className="settings-btn font-mono text-[11px]"
                      title={`Copy: ollama pull ${m.id}`}
                    >
                      {copiedModel === m.id ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedModel === m.id ? "Copied" : `ollama pull ${m.id}`}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default OllamaPanel;
