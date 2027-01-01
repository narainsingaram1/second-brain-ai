import "../settings.css";
import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Link2,
  Moon,
  MousePointerClick,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  User,
} from "lucide-react";
import type { AuthSession, NudgeSettings } from "../types";
import { askForNotifications, canAskForNotifications } from "../services/deviceNotifications";
import { PageHeading } from "./workspace/PageHeading";
import { BrowserAgentSettings } from "./BrowserAgentSettings";
import { WebSearchSettings } from "./WebSearchSettings";
import { DesktopControlSettings } from "./DesktopControlSettings";
import { SavedLoginsSettings } from "./SavedLoginsSettings";
import { PermissionsSettings } from "./PermissionsSettings";
import { AgentToolsSettings } from "./AgentToolsSettings";
import { ServerKeyField } from "./ServerKeyField";
import { OllamaPanel } from "./OllamaPanel";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { ConnectedApps } from "./connections/ConnectedApps";
import { TelegramPanel } from "./TelegramPanel";
import { serverFeatures } from "../services/serverApi";
import {
  DEFAULT_MODEL,
  DEFAULT_VISION_MODEL,
  getVisionAlways,
  getVisionModel,
  OPENROUTER_MODELS,
  setVisionAlways,
  setVisionModel,
  testOpenRouterKey,
  VISION_MODELS,
} from "../services/openrouter";
import {
  DEFAULT_PROVIDER_BASE,
  GEMINI_DEFAULT_MODEL,
  GEMINI_MODELS,
  GEMINI_PROVIDER_BASE,
  GROQ_DEFAULT_MODEL,
  GROQ_MODELS,
  GROQ_PROVIDER_BASE,
  HAI_DEFAULT_MODEL,
  HAI_PROVIDER_BASE,
  OLLAMA_DEFAULT_MODEL,
  OLLAMA_KEY_PLACEHOLDER,
  OLLAMA_MODELS,
  OLLAMA_PROVIDER_BASE,
  isGeminiProvider,
  isGroqProvider,
  isHaiProvider,
  isOllamaProvider,
  setGeminiModel,
  setGroqProviderModel,
  setOllamaModel,
  normalizeProviderBase,
  providerBase,
  providerFetch,
  setProviderBase,
  validProviderModel,
} from "../services/providerTransport";
import { hasNativeApproval } from "../services/nativeApproval";

export type SettingsSectionId =
  | "ai"
  | "general"
  | "permissions"
  | "automation"
  | "connections"
  | "data";

interface SettingsViewProps {
  openRouterKey: string;
  onSaveKey: (key: string) => void;
  selectedModel: string;
  onSelectModel: (model: string) => void;
  theme: "light" | "dark";
  onSetTheme: (theme: "light" | "dark") => void;
  onExportBackup: () => void;
  workspaceControls?: React.ReactNode;
  onOpenMemory?: () => void;
  askBeforeChanges?: boolean;
  onAskBeforeChanges?: (value: boolean) => void;
  deletedItems?: React.ReactNode;
  emailChecking?: boolean;
  onEmailChecking?: (value: boolean) => void;
  noteFiling?: "auto" | "suggest" | "off";
  onNoteFiling?: (value: "auto" | "suggest" | "off") => void;
  nudges?: NudgeSettings;
  onNudges?: (value: NudgeSettings) => void;
  session?: AuthSession;
  onOpenAuth?: () => void;
  initialSection?: SettingsSectionId;
  sectionRequestNonce?: number;
}

interface NavItem {
  id: SettingsSectionId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  badge?: "info" | "warning";
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  openRouterKey,
  onSaveKey,
  selectedModel,
  onSelectModel,
  theme,
  onSetTheme,
  onExportBackup,
  workspaceControls,
  onOpenMemory,
  askBeforeChanges = false,
  onAskBeforeChanges,
  noteFiling = "auto",
  deletedItems,
  emailChecking = false,
  onEmailChecking,
  onNoteFiling,
  nudges = { on: true, evening: true },
  onNudges,
  session,
  onOpenAuth,
  initialSection = "ai",
  sectionRequestNonce = 0,
}) => {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(initialSection);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection, sectionRequestNonce]);

  const [canNotify, setCanNotify] = useState(canAskForNotifications);
  const [keyInput, setKeyInput] = useState(openRouterKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [modelInput, setModelInput] = useState(selectedModel);
  const [useCustomModel, setUseCustomModel] = useState(
    !OPENROUTER_MODELS.some((model) => model.id === selectedModel),
  );
  const [customModelInput, setCustomModelInput] = useState(
    !OPENROUTER_MODELS.some((model) => model.id === selectedModel) ? selectedModel : "",
  );
  const [visionInput, setVisionInput] = useState(getVisionModel);
  const [visionAlways, setVisionAlwaysState] = useState(getVisionAlways);
  const [apiBaseInput, setApiBaseInput] = useState(() => providerBase());
  const [customEndpointMode, setCustomEndpointMode] = useState(() => {
    const base = normalizeProviderBase(providerBase());
    return base !== DEFAULT_PROVIDER_BASE && !isHaiProvider(base) && !isGeminiProvider(base) && !isGroqProvider(base) && !isOllamaProvider(base);
  });

  const [serverKeys, setServerKeys] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [appsAvailable, setAppsAvailable] = useState(false);
  const [telegramAvailable, setTelegramAvailable] = useState(false);

  useEffect(() => {
    let live = true;
    serverFeatures()
      .then((f) => {
        if (!live) return;
        setServerKeys(f.secrets);
        setGoogleAvailable(f.google);
        setAppsAvailable(f.connectors);
        setTelegramAvailable(f.telegram);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const currentBase = providerBase();
    const normalized = normalizeProviderBase(currentBase);
    const knownModels = isOllamaProvider(normalized)
      ? OLLAMA_MODELS
      : isGeminiProvider(normalized)
        ? GEMINI_MODELS
        : isGroqProvider(normalized)
          ? GROQ_MODELS
          : OPENROUTER_MODELS;
    const isCustom = !knownModels.some((model) => model.id === selectedModel);
    setKeyInput(openRouterKey === OLLAMA_KEY_PLACEHOLDER && !isOllamaProvider(normalized) ? "" : openRouterKey);
    setModelInput(selectedModel);
    setUseCustomModel(isCustom);
    setCustomModelInput(isCustom ? selectedModel : "");
    setVisionInput(getVisionModel());
    setApiBaseInput(currentBase);
    setCustomEndpointMode(normalized !== DEFAULT_PROVIDER_BASE && !isHaiProvider(normalized) && !isGeminiProvider(normalized) && !isGroqProvider(normalized) && !isOllamaProvider(normalized));
  }, [openRouterKey, selectedModel]);

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  const targetBase = normalizeProviderBase(apiBaseInput);
  const hai = isHaiProvider(targetBase);
  const gemini = isGeminiProvider(targetBase);
  const groq = isGroqProvider(targetBase);
  const ollama = isOllamaProvider(targetBase);
  const isOpenRouter = !customEndpointMode && targetBase === DEFAULT_PROVIDER_BASE;
  const presets = ollama
    ? OLLAMA_MODELS
    : gemini
      ? GEMINI_MODELS
      : groq
        ? GROQ_MODELS
        : hai
        ? [
            {
              id: HAI_DEFAULT_MODEL,
              name: "Qwen3.8 27B",
              desc: "Suggested alias — use Load models to confirm access",
            },
          ]
        : targetBase === DEFAULT_PROVIDER_BASE
          ? OPENROUTER_MODELS
          : [];

  const chooseProvider = (base: string, isCustom = false) => {
    setCustomEndpointMode(isCustom);
    setApiBaseInput(base);
    setAvailableModels([]);
    setTestResult(null);
    setSaveSuccess(false);
    if (!isCustom && !isOllamaProvider(base) && keyInput === OLLAMA_KEY_PLACEHOLDER) {
      setKeyInput("");
    }
    if (!isCustom) {
      // Gemini and recommended Ollama models read images themselves, so the chat model is the vision model too.
      const model = isOllamaProvider(base)
        ? OLLAMA_DEFAULT_MODEL
        : isHaiProvider(base)
          ? HAI_DEFAULT_MODEL
          : isGeminiProvider(base)
            ? GEMINI_DEFAULT_MODEL
            : isGroqProvider(base)
              ? GROQ_DEFAULT_MODEL
              : DEFAULT_MODEL;
      setModelInput(model);
      setUseCustomModel(false);
      setCustomModelInput("");
      setVisionInput(
        isOllamaProvider(base)
          ? OLLAMA_DEFAULT_MODEL
          : isHaiProvider(base)
            ? HAI_DEFAULT_MODEL
            : isGeminiProvider(base)
              ? GEMINI_DEFAULT_MODEL
              : isGroqProvider(base)
                ? GROQ_DEFAULT_MODEL
                : DEFAULT_VISION_MODEL,
      );
    } else {
      setUseCustomModel(true);
    }
  };

  const loadModels = async () => {
    setLoadingModels(true);
    setTestResult(null);
    try {
      const res = await providerFetch("models", keyInput, {}, AbortSignal.timeout(15000), targetBase);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Model list failed (HTTP ${res.status})`);
      const ids = (data?.data || [])
        .map((m: { id: string }) => m.id)
        .filter((id: unknown): id is string => typeof id === "string");
      setAvailableModels(ids);
      setTestResult({
        success: true,
        message: `${ids.length} available models loaded. Select one from the list below.`,
      });
    } catch (e) {
      setTestResult({
        success: false,
        message: e instanceof Error ? e.message : "Could not load models",
      });
    } finally {
      setLoadingModels(false);
    }
  };

  const modelToSave = useCustomModel ? customModelInput.trim() : modelInput;
  const isModelValid = validProviderModel(modelToSave, targetBase);
  const visionToSave =
    (hai && visionInput.trim() === HAI_DEFAULT_MODEL) ||
    (gemini && GEMINI_MODELS.some((m) => m.id === visionInput.trim())) ||
    (groq && GROQ_MODELS.some((m) => m.id === visionInput.trim())) ||
    (ollama && OLLAMA_MODELS.some((m) => m.id === visionInput.trim()))
      ? modelToSave
      : visionInput.trim();
  const isVisionValid = validProviderModel(visionInput.trim(), targetBase);
  const apiBaseValid =
    apiBaseInput.trim() === "" ||
    (() => {
      try {
        const url = new URL(apiBaseInput.trim());
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    })();

  const isDirty = useMemo(() => {
    const savedBase = normalizeProviderBase(providerBase());
    const draftBase = normalizeProviderBase(apiBaseInput);
    const savedVision = getVisionModel();
    const keyChanged = !serverKeys && keyInput.trim() !== (openRouterKey || "").trim();
    return (
      keyChanged ||
      draftBase !== savedBase ||
      modelToSave !== selectedModel ||
      visionToSave !== savedVision
    );
  }, [apiBaseInput, keyInput, modelToSave, openRouterKey, selectedModel, serverKeys, visionToSave]);

  const handleDiscard = () => {
    const isCustom = !OPENROUTER_MODELS.some((model) => model.id === selectedModel);
    const savedBase = providerBase();
    const normalized = normalizeProviderBase(savedBase);
    setKeyInput(openRouterKey);
    setModelInput(selectedModel);
    setUseCustomModel(isCustom);
    setCustomModelInput(isCustom ? selectedModel : "");
    setVisionInput(getVisionModel());
    setApiBaseInput(savedBase);
    setCustomEndpointMode(normalized !== DEFAULT_PROVIDER_BASE && !isHaiProvider(normalized) && !isGeminiProvider(normalized) && !isGroqProvider(normalized) && !isOllamaProvider(normalized));
    setTestResult(null);
    setSaveSuccess(false);
  };

  const handleTestKey = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testOpenRouterKey(
        keyInput,
        isModelValid ? modelToSave : undefined,
        apiBaseInput.trim() || undefined,
      );
      setTestResult(res);
    } catch (err: any) {
      setTestResult({ success: false, message: err?.message || "Test failed" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    if (!isModelValid || !isVisionValid || !apiBaseValid) return;
    setProviderBase(apiBaseInput);
    if (hai) {
      try {
        localStorage.setItem("synapse.haiModel", modelToSave);
      } catch {
        /* Preference only. */
      }
    }
    if (gemini) setGeminiModel(modelToSave);
    if (groq) setGroqProviderModel(modelToSave);
    if (ollama) setOllamaModel(modelToSave);
    if (!serverKeys) {
      if (ollama) {
        if (!openRouterKey?.trim()) onSaveKey(OLLAMA_KEY_PLACEHOLDER);
      } else {
        onSaveKey(keyInput.trim());
      }
    }
    onSelectModel(modelToSave);
    setVisionModel(visionToSave);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const hasConnections = appsAvailable || googleAvailable || telegramAvailable || activeSection === "connections";
  const isDesktopApp = hasNativeApproval();
  const missingKey = !serverKeys && !isOllamaProvider() && !openRouterKey?.trim();

  const navGroups: Array<{ label: string; items: NavItem[] }> = [
    {
      label: "Assistant",
      items: [
        { id: "ai", label: "AI & Models", icon: Cpu, badge: missingKey ? "warning" : undefined },
        { id: "general", label: "General & Memory", icon: SlidersHorizontal },
      ],
    },
    {
      label: "Control & Tools",
      items: [
        { id: "permissions", label: "Permissions & Safety", icon: ShieldCheck },
        {
          id: "automation",
          label: isDesktopApp ? "Browser & Desktop" : "Browser Agent",
          icon: MousePointerClick,
        },
        ...(hasConnections ? [{ id: "connections" as const, label: "Connections", icon: Link2 }] : []),
      ],
    },
    {
      label: "Workspace",
      items: [{ id: "data", label: "Account & Data", icon: Database }],
    },
  ];

  const user = session?.currentUser;
  const userName = user?.name || user?.email?.split("@")[0] || "Guest";

  return (
    <section className="settings-page" aria-label="Settings">
      <PageHeading
        title="Settings"
        description="Configure your AI provider, safety permissions, browser tools, connections, and workspace data."
      />

      <div className="settings-shell">
        <nav className="settings-nav" role="tablist" aria-label="Settings sections">
          {navGroups.map((group) => (
            <div className="settings-nav-group" key={group.label}>
              <p className="settings-nav-group-label">{group.label}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const selected = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`settings-tab-${item.id}`}
                    aria-selected={selected}
                    aria-controls={`settings-panel-${item.id}`}
                    onClick={() => setActiveSection(item.id)}
                    className="settings-nav-item"
                  >
                    <Icon size={16} strokeWidth={1.6} />
                    <span>{item.label}</span>
                    {item.badge && (
                      <span
                        className={`settings-nav-badge ${item.badge === "warning" ? "is-warning" : ""}`}
                        title="API key not configured"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div
          className="settings-content"
          role="tabpanel"
          id={`settings-panel-${activeSection}`}
          aria-labelledby={`settings-tab-${activeSection}`}
        >
          {activeSection === "ai" && (
            <>
              <div className="settings-section-header">
                <h2>AI & Models</h2>
                <p>
                  Choose your AI provider, enter your API key, and pick the default chat and vision models.
                </p>
              </div>

              {/* Card 1: AI Provider */}
              <section className="settings-card" aria-labelledby="api-address-heading">
                <div>
                  <h3 id="api-address-heading" className="settings-card-title">
                    <Globe size={16} />
                    <span>AI Provider</span>
                  </h3>
                  <p className="settings-card-desc">
                    Use OpenRouter for access to Claude, Gemini, and DeepSeek, connect Google AI Studio or Groq directly with your own key, run Ollama locally, or point to HAI or a custom OpenAI-compatible endpoint. Saved on this device.
                  </p>
                </div>

                <div className="settings-provider-grid">
                  <button
                    type="button"
                    aria-pressed={isOpenRouter}
                    onClick={() => chooseProvider(DEFAULT_PROVIDER_BASE, false)}
                    className="settings-choice-card"
                  >
                    <strong>OpenRouter</strong>
                    <span>Recommended · multi-provider</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={gemini}
                    onClick={() => chooseProvider(GEMINI_PROVIDER_BASE, false)}
                    className="settings-choice-card"
                  >
                    <strong>Google AI Studio</strong>
                    <span>Gemini · hears your voice</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={groq}
                    onClick={() => chooseProvider(GROQ_PROVIDER_BASE, false)}
                    className="settings-choice-card"
                  >
                    <strong>Groq</strong>
                    <span>Ultra-fast · free tier available</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={ollama}
                    onClick={() => chooseProvider(OLLAMA_PROVIDER_BASE, false)}
                    className="settings-choice-card"
                  >
                    <strong>Ollama (Local)</strong>
                    <span>Free &amp; private · runs on Mac</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={hai}
                    onClick={() => chooseProvider(HAI_PROVIDER_BASE, false)}
                    className="settings-choice-card"
                  >
                    <strong>HAI · Qwen3.8 27B</strong>
                    <span>OpenAI-compatible API</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={customEndpointMode}
                    onClick={() => chooseProvider(customEndpointMode ? apiBaseInput : "", true)}
                    className="settings-choice-card"
                  >
                    <strong>Custom endpoint</strong>
                    <span>Local or self-hosted URL</span>
                  </button>
                </div>

                <div>
                  <label htmlFor="api-address" className="settings-field-label">
                    API base address
                  </label>
                  <input
                    id="api-address"
                    type="url"
                    value={apiBaseInput}
                    placeholder={DEFAULT_PROVIDER_BASE}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!apiBaseValid}
                    onChange={(event) => {
                      const val = event.target.value;
                      setApiBaseInput(val);
                      const normalized = normalizeProviderBase(val);
                      setCustomEndpointMode(normalized !== DEFAULT_PROVIDER_BASE && !isHaiProvider(normalized) && !isGeminiProvider(normalized) && !isGroqProvider(normalized) && !isOllamaProvider(normalized));
                      setAvailableModels([]);
                      setTestResult(null);
                      setSaveSuccess(false);
                    }}
                    className="settings-input font-mono"
                  />
                  {apiBaseInput.trim() &&
                    apiBaseInput.trim().toLowerCase() !== DEFAULT_PROVIDER_BASE.toLowerCase() && (
                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        <button
                          type="button"
                          onClick={() => chooseProvider(DEFAULT_PROVIDER_BASE, false)}
                          className="text-xs font-medium px-2.5 py-1 rounded-lg border border-line text-secondary hover:text-ink hover:bg-raised transition-colors"
                        >
                          Use OpenRouter instead
                        </button>
                        <span className="text-xs text-muted">
                          All AI calls on this device will use {normalizeProviderBase(apiBaseInput)}
                        </span>
                      </div>
                    )}
                  {!apiBaseValid && (
                    <p role="alert" className="form-error">
                      Enter a full http:// or https:// address.
                    </p>
                  )}
                </div>
              </section>

              {/* Card 2: API Key or Local Ollama Setup */}
              <section className="settings-card" aria-labelledby="api-key-heading">
                <div className="settings-card-header">
                  <div>
                    <h3 id="api-key-heading" className="settings-card-title">
                      <ShieldCheck size={16} className="text-[var(--workspace-success)]" />
                      <span>{ollama ? "Local Ollama Server" : "AI Provider Key"}</span>
                    </h3>
                    <p className="settings-card-desc">
                      {ollama
                        ? "Runs completely on your Mac with no API key and zero per-token cost. Pick a multimodal model below to handle text, images, and tools."
                        : serverKeys
                          ? "Encrypted on the server so your browser never holds the raw key."
                          : "Stored locally on this device and sent only to your selected AI provider."}
                    </p>
                  </div>
                  {!ollama && !serverKeys && (
                    <a
                      href={hai ? "https://hai.mehapps.com/ui" : gemini ? "https://aistudio.google.com/apikey" : groq ? "https://console.groq.com/keys" : "https://openrouter.ai/keys"}
                      target="_blank"
                      rel="noreferrer"
                      className="settings-btn shrink-0"
                    >
                      <span>Get API Key</span>
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>

                {ollama ? (
                  <OllamaPanel
                    apiBase={targetBase}
                    selectedModel={modelToSave}
                    testing={testing}
                    onTestConnection={handleTestKey}
                    onModelsChanged={(ids) => {
                      if (ids.length) setAvailableModels(ids);
                    }}
                    onSelectModel={(model) => {
                      const inPresets = OLLAMA_MODELS.some((m) => m.id === model);
                      if (inPresets) {
                        setModelInput(model);
                        setUseCustomModel(false);
                      } else {
                        setCustomModelInput(model);
                        setUseCustomModel(true);
                      }
                      setVisionInput(model);
                      setSaveSuccess(false);
                    }}
                  />
                ) : serverKeys ? (
                  <ServerKeyField
                    localKey={openRouterKey}
                    onKeyInputChange={setKeyInput}
                    onUseKey={(key) => {
                      setProviderBase(apiBaseInput);
                      if (hai) {
                        try {
                          localStorage.setItem("synapse.haiModel", modelToSave);
                        } catch {
                          /* Preference only. */
                        }
                      }
                      if (gemini) setGeminiModel(modelToSave);
                      if (groq) setGroqProviderModel(modelToSave);
                      onSelectModel(modelToSave);
                      setVisionModel(visionToSave);
                      onSaveKey(key);
                    }}
                    base={normalizeProviderBase(apiBaseInput)}
                    model={isModelValid ? modelToSave : undefined}
                  />
                ) : (
                  <div className="space-y-2.5" data-iris-off="API keys: the user enters these.">
                    <label htmlFor="provider-api-key" className="settings-field-label">
                      Provider API key
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <div className="relative flex-1 min-w-0 w-full">
                        <input
                          id="provider-api-key"
                          type={showKey ? "text" : "password"}
                          placeholder={groq ? "Enter your Groq API key (e.g. gsk_...)" : "Enter your provider API key (e.g. sk-or-v1-...)"}
                          value={keyInput}
                          onChange={(e) => {
                            setKeyInput(e.target.value);
                            setTestResult(null);
                            setSaveSuccess(false);
                          }}
                          className="settings-input font-mono pr-10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey(!showKey)}
                          aria-label={showKey ? "Hide API key" : "Show API key"}
                          className="icon-control absolute right-1 top-1/2 -translate-y-1/2"
                        >
                          {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleTestKey}
                        disabled={testing || !keyInput || !isModelValid || !apiBaseValid}
                        className="settings-btn shrink-0"
                      >
                        {testing ? <RefreshCw size={14} className="animate-spin" /> : "Test connection"}
                      </button>
                    </div>
                    <p className="text-xs text-muted leading-normal">
                      Saved locally on your device (and in Rust core <code className="font-mono text-ink">~/.second_brain_ai/openrouter.key</code>).
                    </p>
                  </div>
                )}

                {testResult && (
                  <div
                    role="status"
                    className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                      testResult.success
                        ? "bg-raised text-[var(--workspace-success)] border-line"
                        : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/50"
                    }`}
                  >
                    {testResult.success ? (
                      <CheckCircle2 size={15} className="shrink-0 text-[var(--workspace-success)]" />
                    ) : (
                      <AlertTriangle size={15} className="shrink-0 text-rose-500" />
                    )}
                    <span>{testResult.message}</span>
                  </div>
                )}
              </section>

              {/* Card 3: Default Intelligence Model */}
              <section className="settings-card" aria-labelledby="chat-model-heading">
                <div className="settings-card-header">
                  <div>
                    <h3 id="chat-model-heading" className="settings-card-title">
                      <Cpu size={16} />
                      <span>Default Chat Model</span>
                    </h3>
                    <p className="settings-card-desc">
                      Powers conversations, task breakdowns, notes synthesis, and tool actions.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingModels || (!ollama && !keyInput) || !apiBaseValid}
                    onClick={loadModels}
                    className="settings-btn shrink-0"
                  >
                    <RefreshCw size={13} className={loadingModels ? "animate-spin" : ""} />
                    <span>{loadingModels ? "Loading…" : "Load models"}</span>
                  </button>
                </div>

                {availableModels.length > 0 && (
                  <div>
                    <label htmlFor="available-provider-models" className="settings-field-label">
                      Models returned by provider ({availableModels.length})
                    </label>
                    <select
                      id="available-provider-models"
                      aria-label="Available provider models"
                      value={modelToSave}
                      onChange={(e) => {
                        setCustomModelInput(e.target.value);
                        setUseCustomModel(true);
                        setSaveSuccess(false);
                      }}
                      className="settings-select font-mono"
                    >
                      <option value={modelToSave}>{modelToSave}</option>
                      {availableModels
                        .filter((id) => id !== modelToSave)
                        .map((id) => (
                          <option key={id} value={id}>
                            {id}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {presets.length > 0 && (
                  <div className="settings-model-list">
                    {presets.map((m) => {
                      const isSelected = !useCustomModel && modelInput === m.id;
                      return (
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          key={m.id}
                          onClick={() => {
                            setModelInput(m.id);
                            setUseCustomModel(false);
                            setSaveSuccess(false);
                          }}
                          className="settings-model-option"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-ink">{m.name}</span>
                              <code className="text-[11px] font-mono text-muted">{m.id}</code>
                              {m.id === (ollama ? OLLAMA_DEFAULT_MODEL : groq ? GROQ_DEFAULT_MODEL : gemini ? GEMINI_DEFAULT_MODEL : DEFAULT_MODEL) && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-raised border border-line text-secondary">
                                  Recommended
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted mt-0.5">{m.desc}</p>
                          </div>
                          <span className="settings-radio-dot" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                )}

                <div
                  className={`p-3.5 rounded-xl border transition-colors space-y-2.5 ${
                    useCustomModel ? "border-[var(--workspace-accent)] bg-tint/40" : "border-line"
                  }`}
                >
                  <label className="flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
                    <input
                      type="radio"
                      name="custom-openrouter-model"
                      checked={useCustomModel}
                      onChange={() => {
                        setUseCustomModel(true);
                        setSaveSuccess(false);
                      }}
                    />
                    <span>Custom model ID</span>
                  </label>
                  <div>
                    <label htmlFor="custom-openrouter-model-id" className="settings-field-label">
                      Model ID
                    </label>
                    <input
                      id="custom-openrouter-model-id"
                      type="text"
                      value={customModelInput}
                      placeholder={ollama ? OLLAMA_DEFAULT_MODEL : groq ? GROQ_DEFAULT_MODEL : hai ? HAI_DEFAULT_MODEL : "provider/model-name"}
                      autoComplete="off"
                      spellCheck={false}
                      aria-describedby="custom-openrouter-model-help"
                      aria-invalid={useCustomModel && !isModelValid}
                      onChange={(event) => {
                        setCustomModelInput(event.target.value);
                        setUseCustomModel(true);
                        setSaveSuccess(false);
                      }}
                      className="settings-input font-mono"
                    />
                    <p id="custom-openrouter-model-help" className="text-xs text-muted mt-1.5 leading-normal">
                      Enter the exact model ID from your provider. HAI aliases may have no slash. Choose a model with tool support for AI actions.
                    </p>
                    {useCustomModel && !isModelValid && (
                      <p role="alert" className="form-error">
                        Enter a model ID without spaces (OpenRouter requires provider/model-name).
                      </p>
                    )}
                  </div>
                </div>
              </section>

              {/* Card 4: Vision Model */}
              <section className="settings-card" aria-labelledby="vision-model-heading">
                <div>
                  <h3 id="vision-model-heading" className="settings-card-title">
                    <Eye size={16} />
                    <span>Vision Model (Images)</span>
                  </h3>
                  <p className="settings-card-desc">
                    Reads pasted screenshots and photos when your chat model cannot see images directly. Multimodal chat models like Claude or Gemini inspect images on their own, unless you turn on the switch below.
                  </p>
                </div>

                <div>
                  <label htmlFor="vision-model-id" className="settings-field-label">
                    Vision model ID
                  </label>
                  <input
                    id="vision-model-id"
                    list="vision-model-options"
                    value={visionInput}
                    placeholder={DEFAULT_VISION_MODEL}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!isVisionValid}
                    onChange={(event) => {
                      setVisionInput(event.target.value);
                      setSaveSuccess(false);
                    }}
                    className="settings-input font-mono"
                  />
                  <datalist id="vision-model-options">
                    {(hai ? [] : ollama ? OLLAMA_MODELS : VISION_MODELS).map((m) => (
                      <option key={m.id} value={m.id}>
                        {`${m.name} — ${m.desc}`}
                      </option>
                    ))}
                  </datalist>
                  {!hai && (
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {(ollama ? OLLAMA_MODELS : VISION_MODELS).map((m) => {
                        const active = visionInput.trim() === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            title={m.desc}
                            onClick={() => {
                              setVisionInput(m.id);
                              setSaveSuccess(false);
                            }}
                            className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                              active
                                ? "bg-tint border-[var(--workspace-accent)] text-ink font-medium"
                                : "border-line text-secondary hover:bg-raised hover:text-ink"
                            }`}
                          >
                            {m.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!isVisionValid && (
                    <p role="alert" className="form-error">
                      Enter a valid model ID without spaces.
                    </p>
                  )}
                  {!ollama && (
                    <label className="flex items-start gap-2.5 cursor-pointer text-xs mt-3">
                      <input
                        type="checkbox"
                        checked={visionAlways}
                        onChange={(event) => {
                          setVisionAlways(event.target.checked);
                          setVisionAlwaysState(event.target.checked);
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="text-ink font-medium">Always read images with this model</strong>
                        <span className="block text-muted mt-0.5">
                          Your chat model gets the vision model's description instead of the image. Use it to pair a free text model with a free vision model, or when your chat model says it can't see attachments.
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              </section>

              {/* Save Bar */}
              <div className="settings-save-bar">
                <div className="text-xs flex items-center gap-2">
                  {saveSuccess ? (
                    <span className="text-[var(--workspace-success)] font-medium flex items-center gap-1.5">
                      <Check size={14} />
                      Settings saved
                    </span>
                  ) : isDirty ? (
                    <span className="text-amber-600 dark:text-amber-400 font-medium">
                      You have unsaved AI & model changes
                    </span>
                  ) : (
                    <span className="text-muted">All AI & model settings are up to date</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isDirty && (
                    <button type="button" onClick={handleDiscard} className="settings-btn">
                      <RotateCcw size={13} />
                      <span>Discard</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={!isModelValid || !isVisionValid || !apiBaseValid}
                    className="settings-btn-primary"
                  >
                    <Save size={14} />
                    <span>Save changes</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {activeSection === "general" && (
            <>
              <div className="settings-section-header">
                <h2>General & Memory</h2>
                <p>Customize how Iris looks and manage what the assistant remembers across conversations.</p>
              </div>

              <section className="settings-card" aria-labelledby="appearance-heading">
                <div>
                  <h3 id="appearance-heading" className="settings-card-title">
                    {theme === "dark" ? <Moon size={16} /> : <Sun size={16} />}
                    <span>Appearance</span>
                  </h3>
                  <p className="settings-card-desc">Choose your preferred color theme for Iris.</p>
                </div>

                <div className="settings-theme-grid">
                  <button
                    type="button"
                    aria-pressed={theme === "light"}
                    onClick={() => onSetTheme("light")}
                    className="settings-theme-card"
                  >
                    <span className="settings-theme-swatch bg-[#fafafa] text-[#171717]">
                      <Sun size={16} />
                    </span>
                    <div>
                      <strong className="block text-sm font-medium text-ink">Light</strong>
                      <span className="text-xs text-muted">Bright paper canvas</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-pressed={theme === "dark"}
                    onClick={() => onSetTheme("dark")}
                    className="settings-theme-card"
                  >
                    <span className="settings-theme-swatch bg-[#0a0a0a] text-[#f2f2f2]">
                      <Moon size={16} />
                    </span>
                    <div>
                      <strong className="block text-sm font-medium text-ink">Dark</strong>
                      <span className="text-xs text-muted">Low-glare graphite</span>
                    </div>
                  </button>
                </div>
              </section>

              {onOpenMemory && (
                <section className="settings-card" aria-labelledby="memory-heading">
                  <div className="settings-card-header">
                    <div>
                      <h3 id="memory-heading" className="settings-card-title">
                        <Brain size={16} />
                        <span>Assistant Memory</span>
                      </h3>
                      <p className="settings-card-desc">
                        View, edit, or delete facts and preferences Synapse has learned about you.
                      </p>
                    </div>
                    <button type="button" onClick={onOpenMemory} className="settings-btn shrink-0">
                      <span>Manage memory</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </section>
              )}
            </>
          )}

          {activeSection === "permissions" && (
            <>
              <div className="settings-section-header">
                <h2>Permissions & Safety</h2>
                <p>
                  Control when Iris must ask for your confirmation before editing your records or acting in apps and websites.
                </p>
              </div>
              <div className="settings-embedded-stack">
                <PermissionsSettings
                  askBeforeChanges={askBeforeChanges}
                  onAskBeforeChanges={onAskBeforeChanges}
                />
                {onEmailChecking && <section className="p-5 rounded-xl border border-line" aria-labelledby="email-checking-heading">
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span><strong id="email-checking-heading" className="block text-[14.5px] font-medium text-ink">Find to-dos in new email</strong>
                      <span className="block mt-1 text-[13px] text-muted leading-relaxed">With Gmail connected, new inbox mail is sent to your AI provider when you open Synapse, and Home suggests tasks and events. Nothing is added until you add it.</span></span>
                    <input type="checkbox" role="switch" className="mt-1 shrink-0" checked={emailChecking} onChange={e => onEmailChecking(e.target.checked)} />
                  </label>
                </section>}
                {onNudges && <section className="p-5 rounded-xl border border-line space-y-4" aria-label="Reminders">
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span><strong className="block text-[14.5px] font-medium text-ink">Reminders</strong>
                      <span className="block mt-1 text-[13px] text-muted leading-relaxed">Shown while Synapse is open: times you asked to be reminded, tasks due within two hours, and events starting soon. Connect Telegram to get them when it's closed.</span></span>
                    <input type="checkbox" role="switch" className="mt-1 shrink-0" checked={nudges.on} onChange={e => onNudges({ ...nudges, on: e.target.checked })} />
                  </label>
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span><strong className="block text-[14.5px] font-medium text-ink">Evening look ahead</strong>
                      <span className="block mt-1 text-[13px] text-muted leading-relaxed">Around 7 PM: what's still open today, what's due tomorrow, and habit streaks about to end.</span></span>
                    <input type="checkbox" role="switch" className="mt-1 shrink-0" checked={nudges.evening} onChange={e => onNudges({ ...nudges, evening: e.target.checked })} />
                  </label>
                  {canNotify && <button type="button" className="text-[13px] font-medium text-ink underline underline-offset-2" onClick={() => { void askForNotifications().then(() => setCanNotify(canAskForNotifications())); }}>Also notify me when Synapse is in the background</button>}
                </section>}
                {onNoteFiling && <section className="p-5 rounded-xl border border-line space-y-3" aria-labelledby="note-filing-heading">
                  <h4 id="note-filing-heading" className="text-[14.5px] font-medium text-ink">New notes with no folder</h4>
                  <p className="text-[13px] text-muted leading-relaxed">Iris can pick a folder and tags, and point out related notes. It never moves a note you filed yourself, and you can undo it.</p>
                  <select aria-label="What happens to new notes with no folder" value={noteFiling} onChange={e => onNoteFiling(e.target.value as "auto" | "suggest" | "off")}
                    className="w-full px-3 py-2 rounded-lg border border-line bg-raised text-ink text-[13px]">
                    <option value="auto">File them for me</option>
                    <option value="suggest">Only suggest a place</option>
                    <option value="off">Leave them alone</option>
                  </select>
                  {askBeforeChanges && noteFiling === "auto" && <p className="text-xs text-muted">You asked to approve every change, so these are only suggested.</p>}
                </section>}
              </div>
            </>
          )}

          {activeSection === "automation" && (
            <>
              <div className="settings-section-header">
                <h2>{isDesktopApp ? "Browser & Desktop" : "Browser Agent"}</h2>
                <p>
                  {isDesktopApp
                    ? "Choose how the assistant searches the web, connect Chrome, and manage Mac app permissions, saved Keychain logins, and MCP tool access."
                    : "Choose how the assistant searches the web, connect the Synapse Chrome extension, and decide which websites it may interact with."}
                </p>
              </div>
              <div className="settings-embedded-stack">
                <WebSearchSettings />
                <BrowserAgentSettings />
                <DesktopControlSettings />
                <SavedLoginsSettings />
                <AgentToolsSettings />
              </div>
            </>
          )}

          {activeSection === "connections" && (
            <>
              <div className="settings-section-header">
                <h2>Connections</h2>
                <p>Link external services so Iris can work in your apps, tell you what's new in them, and message you on Telegram.</p>
              </div>
              <div className="settings-embedded-stack">
                {googleAvailable && (
                  <section aria-label="Google Calendar and Gmail">
                    <ConnectionsPanel />
                  </section>
                )}
                {appsAvailable && (
                  <section aria-label="Apps">
                    <ConnectedApps />
                  </section>
                )}
                {telegramAvailable && (
                  <section aria-label="Telegram">
                    <TelegramPanel />
                  </section>
                )}
                {!appsAvailable && !googleAvailable && !telegramAvailable && (
                  <section className="text-xs text-muted">
                    Google Calendar, Gmail, and Telegram connections are available when signed in to a hosted Synapse account.
                  </section>
                )}
              </div>
            </>
          )}

          {activeSection === "data" && (
            <>
              <div className="settings-section-header">
                <h2>Account & Data</h2>
                <p>Manage your signed-in account, cloud synchronization, and local JSON backups.</p>
              </div>

              <section className="settings-card" aria-labelledby="account-card-heading">
                <div className="settings-card-header">
                  <div>
                    <h3 id="account-card-heading" className="settings-card-title">
                      <User size={16} />
                      <span>Account</span>
                    </h3>
                    <p className="settings-card-desc">
                      {user
                        ? `${userName}${user.email ? ` · ${user.email}` : ""}`
                        : "Currently using a local guest workspace on this device."}
                    </p>
                  </div>
                  {onOpenAuth && (
                    <button type="button" onClick={onOpenAuth} className="settings-btn shrink-0">
                      <span>{user ? "Account details" : "Sign in"}</span>
                    </button>
                  )}
                </div>
              </section>

              {workspaceControls ? (
                <section className="settings-card" aria-labelledby="sync-card-heading">
                  <div>
                    <h3 id="sync-card-heading" className="settings-card-title">
                      <Database size={16} />
                      <span>Workspace & Cloud Sync</span>
                    </h3>
                    <p className="settings-card-desc">
                      Check sync status, export or import a JSON backup, or sign out of your cloud workspace.
                    </p>
                  </div>
                  {workspaceControls}
                </section>
              ) : (
                <section className="settings-card" aria-labelledby="backup-card-heading">
                  <div className="settings-card-header">
                    <div>
                      <h3 id="backup-card-heading" className="settings-card-title">
                        <Database size={16} />
                        <span>Local Data Backup</span>
                      </h3>
                      <p className="settings-card-desc">
                        Export your tasks, habits, notes, and journal entries to a portable JSON file.
                      </p>
                    </div>
                    <button type="button" onClick={onExportBackup} className="settings-btn shrink-0">
                      <Download size={14} />
                      <span>Export backup</span>
                    </button>
                  </div>
                </section>
              )}
              {deletedItems}
            </>
          )}
        </div>
      </div>
    </section>
  );
};

export default SettingsView;
