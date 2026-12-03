import React, { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import {
  chooseGroqModel,
  getGroqIssue,
  getGroqKey,
  getGroqModel,
  listGroqModels,
  looksLikeGroqKey,
  setGroqKey,
  setGroqModel,
} from "../services/groq";

type Status = { kind: "idle" | "checking" | "ok" | "error"; message?: string };

function ago(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/** Groq key and model for voice replies. The key is checked against Groq and stored on this device only. */
export const GroqVoiceSettings: React.FC<{ onConnected?: () => void }> = ({ onConnected }) => {
  const [saved, setSaved] = useState(getGroqKey);
  const [draft, setDraft] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState(getGroqModel);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [issue] = useState(getGroqIssue);
  const abort = useRef<AbortController | null>(null);

  const check = async (key: string, save: boolean) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setStatus({ kind: "checking" });
    try {
      const list = await listGroqModels(key, controller.signal);
      if (controller.signal.aborted) return;
      const chosen = chooseGroqModel(list);
      setModels(list);
      setModel(chosen);
      setGroqModel(chosen);
      if (save) {
        setGroqKey(key);
        setSaved(key.trim());
        setDraft("");
        onConnected?.();
      }
      setStatus({ kind: "ok" });
    } catch (err) {
      if (controller.signal.aborted) return;
      setStatus({ kind: "error", message: err instanceof Error ? err.message : "Couldn't reach Groq." });
    }
  };

  // With a key already saved, load its models so the picker shows what's available now.
  useEffect(() => {
    if (saved) void check(saved, false);
    return () => abort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = draft.trim();
    if (!key) return;
    if (!looksLikeGroqKey(key)) {
      setStatus({ kind: "error", message: "Groq keys start with gsk_. Copy it from console.groq.com/keys." });
      return;
    }
    void check(key, true);
  };

  return (
    <div className="iris-groq">
      {saved ? (
        <div className="iris-groq-row">
          <span className="iris-groq-key">
            {status.kind === "ok" && <Check size={12} />}
            Key ending {saved.slice(-4)}
          </span>
          <button
            type="button"
            className="iris-groq-link"
            onClick={() => {
              setGroqKey("");
              setSaved("");
              setModels([]);
              setStatus({ kind: "idle" });
            }}
          >
            Remove
          </button>
        </div>
      ) : (
        <form className="iris-groq-form" onSubmit={submit}>
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Paste your Groq API key (gsk_…)"
            aria-label="Groq API key"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" disabled={!draft.trim() || status.kind === "checking"}>
            {status.kind === "checking" ? <Loader2 size={13} className="animate-spin" /> : "Save"}
          </button>
        </form>
      )}

      {saved && models.length > 0 && (
        <select
          value={model}
          aria-label="Groq model"
          onChange={(e) => {
            setModel(e.target.value);
            setGroqModel(e.target.value);
          }}
        >
          {models.map((id) => (
            <option key={id} value={id}>{id}</option>
          ))}
        </select>
      )}

      {status.kind === "error" && <span className="iris-groq-error">{status.message}</span>}
      {saved && issue && status.kind !== "error" && Date.now() - issue.at < 86_400_000 && (
        <span className="iris-groq-error">
          Last fallback ({ago(issue.at)}): {issue.reason}.
        </span>
      )}
      {status.kind === "checking" && saved && <span className="iris-popover-note">Checking your key…</span>}

      <span className="iris-popover-note">
        Free tier, no card needed; it has per-minute and daily limits, and Iris switches to your regular model when
        they're hit. With a key, Iris also uses Groq's Whisper to hear you more accurately. The key stays on this
        device and is only used for voice mode.{" "}
        {!saved && (
          <a className="iris-groq-link" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
            Get a free key <ExternalLink size={10} />
          </a>
        )}
      </span>
    </div>
  );
};
