import { useState } from "react";
import { Globe } from "lucide-react";
import { checkExaKey, getExaKey, getJinaKey, readerEnabled, setExaKey, setJinaKey, setReaderEnabled } from "../services/webSearchPrefs";

const field = "mt-1.5 w-full px-3 py-2 rounded-lg border border-line bg-raised text-ink text-xs font-mono";

/** How the assistant searches and reads the web: an optional Exa key, and Jina Reader for pages that need a browser. */
export function WebSearchSettings() {
  const [exa, setExa] = useState(getExaKey);
  const [jina, setJina] = useState(getJinaKey);
  const [reader, setReader] = useState(readerEnabled);
  const [status, setStatus] = useState("");

  const saveExa = async (value: string) => {
    const key = value.trim();
    if (key === getExaKey()) return;
    if (!key) { setExaKey(""); setStatus("Exa removed. Searches go through your AI provider."); return; }
    setStatus("Checking your Exa key…");
    try { await checkExaKey(key); setExaKey(key); setStatus("Exa connected. Searches now go straight to Exa."); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Couldn't check the key."); }
  };
  const toggleReader = () => { const next = !reader; setReaderEnabled(next); setReader(next); };

  return <section className="p-5 rounded-xl border border-line space-y-3" aria-labelledby="web-search-heading" data-iris-off="Search keys: the user enters these.">
    <div>
      <h4 id="web-search-heading" className="text-[14.5px] font-medium text-ink flex items-center gap-2">
        <Globe className="w-4 h-4 text-muted" aria-hidden="true" />
        Web search
      </h4>
      <p className="text-[13px] text-muted leading-relaxed mt-1">
        How the assistant looks things up and opens links. Without a key, searches go through your AI provider.
      </p>
    </div>
    <label className="block text-[13px] text-secondary">Exa API key <span className="text-muted">(optional, faster and fresher search)</span>
      <input type="password" autoComplete="off" spellCheck={false} value={exa} onChange={e => setExa(e.target.value)} onBlur={e => void saveExa(e.target.value)}
        placeholder="Paste a key from dashboard.exa.ai" className={field} />
    </label>
    <label className="flex items-center justify-between gap-4 py-1 text-[13px] text-ink cursor-pointer">
      <span>Read pages that need a browser with Jina Reader <span className="block text-xs text-muted">Pages built with JavaScript, behind bot checks, and PDFs. Only the link is sent.</span></span>
      <input type="checkbox" role="switch" checked={reader} onChange={toggleReader} aria-label="Read hard pages with Jina Reader" />
    </label>
    {reader && <label className="block text-[13px] text-secondary">Jina API key <span className="text-muted">(optional, raises the limit of 20 pages a minute)</span>
      <input type="password" autoComplete="off" spellCheck={false} value={jina} onChange={e => setJina(e.target.value)} onBlur={e => setJinaKey(e.target.value)}
        placeholder="Paste a key from jina.ai" className={field} />
    </label>}
    <p className="text-xs text-muted leading-relaxed">Keys stay on this device and are sent only to Exa or Jina.</p>
    {status && <p className="text-xs text-muted" role="status">{status}</p>}
  </section>;
}
