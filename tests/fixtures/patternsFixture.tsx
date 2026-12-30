// Manual browser fixture for Patterns: a made-up person's four months. No storage reads, no provider requests.
// ?empty starts with nothing, ?few=12 with that many days, ?dark and ?phone show the other looks.
// Serve it with: VITE_AUTH_PROVIDER=local npx vite --port 1453
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/chat.css";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/iris-shell.css";
import "../../src/iris-pages.css";
import "../../src/mobile.css";
import "../../src/workspaces.css";
import "../../src/forms.css";
import { PatternsView } from "../../src/components/patterns/PatternsView";
import { DailyReview } from "../../src/components/review/DailyReview";
import { getLocalDateString } from "../../src/utils/habitStreaks";
import { sampleLife } from "../../src/utils/patterns/sample";
import type { BrainState } from "../../src/types";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("is-phone", params.has("phone"));
document.documentElement.classList.toggle("dark", params.has("dark"));
const base = { userId: "patterns-fixture", tasks: [], events: [], habits: [], journalEntries: [], knowledgeItems: [], trackerItems: [], sections: ["Academic"], subsections: { Academic: ["General"] }, chatHistory: [], conversations: [], selectedModel: "", openRouterKey: "", theme: "light", preferences: {} } as unknown as BrainState;
const life = sampleLife(getLocalDateString(), Number(params.get("few")) || undefined);
function Fixture() {
  const [state, setState] = useState<BrainState>(params.has("empty") ? base : { ...base, ...life, ...(params.has("few") ? { experiments: [] } : {}) });
  Object.assign(window, { __patterns: { state } });
  return <div className="synapse-app h-[var(--app-viewport-height,100dvh)] overflow-hidden flex"><main className="workspace-main flex-1 min-h-0 w-full overflow-y-auto">
    <div className="workspace-page page-patterns w-full mx-auto space-y-6">{params.has("home") ? <DailyReview state={state} onChange={setState} /> : <PatternsView state={state} onChange={setState} onSend={text => { document.title = text; }} />}</div>
  </main></div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
