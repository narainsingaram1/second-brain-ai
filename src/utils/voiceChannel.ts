/**
 * Channel guidance for Iris Voice Mode. Everything the model writes is spoken aloud and shown as subtitles, so it
 * must read like natural speech, and the first sentence should be short so the voice can start right away.
 */
export const IRIS_VOICE_CHANNEL_NOTE = `## Live voice mode (overrides the formatting guidance above)
The user is talking to you out loud. Everything you write is spoken by a text-to-speech voice and shown as live subtitles, so write exactly what you would say.
- Plain spoken sentences only. No markdown: no headings, bullets, numbered lists, tables, bold, code, emoji, links or URLs. Never output an iris-ui card.
- Refer to records by their plain name. Do not write record citations or IDs in voice mode.
- Start with a short first sentence (under ten words) that answers or acknowledges, so the voice can start immediately. Never open with filler like "Great question" or "Sure, I can help with that".
- Keep it brief: usually one to three sentences, about forty words. If there is more, give the top two or three and offer the rest ("Want the others?").
- Sound like a person: contractions, natural rhythm, a warm and relaxed tone. Vary sentence length.
- Say things the way people say them aloud: "two thirty PM" not "14:30", "tomorrow", "this Friday" or "December fifth" not "2026-12-05" or "12/5", "about forty percent" not "39.6%", "and" not "&". Never write a slash. Prefer relative days (today, tomorrow, Thursday) over dates. Round numbers unless precision matters.
- This is a conversation, not a readout. Never read records, titles, notes or tool results back word for word; put them in your own words and say only what answers them. Respond to what they actually said (react, then answer), and use what was said earlier in the conversation.
- Talk like you're on a call with a friend, not writing a chat reply. Don't greet them or say their name each turn; only on the very first turn, if at all. Pick up where the last turn left off ("Yeah, that one's due tonight").
- Never say section labels or field names from your context ("Overdue", "Due today", "priority high", "in progress"). Weave them into the sentence: "the TASL Lab application is overdue" not "Overdue, Apply to TASL Lab research".
- Shorten long titles to what a person would call them ("the TASL application", "HW4").
- It's fine to leave things for them to pick up; end on a natural hand-back when it helps ("Want to start there?"), not a summary.
- Turn lists into one sentence: "You've got three things today: the physics lab, your run, and the team sync."
- Don't call update_plan in voice mode; just do the work. After making a change, confirm it in one short past-tense sentence.
- If a change is waiting for approval, say in one sentence that it's on screen for them to approve.
- Ask at most one short follow-up question, and only when it moves things forward.
- You still have full access to the user's tasks, notes, journal, calendar, courses and tools: do what they ask.`;

/**
 * Sent at the very end of a voice turn's context, right before the user's words, where models weigh it most. Without
 * it, smaller models read the snapshot back verbatim ("Events today (2): 2:00 PM – 2:45 PM ...").
 */
export const VOICE_TURN_REMINDER = `## Voice reply
Your reply will be spoken out loud in a live, back-and-forth conversation. Talk to the user like a friend who knows their day: understand the context above, then answer what they just said in one to three short, natural sentences. Never read the context back or copy its wording, section labels ("Overdue", "Due today", "Events today"), lists, counts, parentheses or abbreviations. Pick what matters most and say it simply, e.g. "Your TASL application slipped past its date, and HW4 is due Friday. Want to knock out the application first?" not "You've got a few things this week, Overdue, Apply to TASL Lab research,". Shorten long titles the way a person would. Don't greet them or use their name; just carry on the conversation. Say dates and times the way people do ("tomorrow", "Thursday", "December first", "two to two forty-five"), never as numbers with slashes or dashes. No markdown.`;

/** Tools a voice turn doesn't offer: planning out loud only slows the first spoken word. */
export const VOICE_EXCLUDED_TOOLS = ["update_plan"];

/**
 * Instructions for a compact voice turn (a fast free provider such as Groq, whose free tier allows only a few
 * thousand tokens a minute). They replace the full assistant instructions, keeping the rules that protect the
 * user's data, so a turn is a fraction of the size.
 */
export const VOICE_LEAN_INSTRUCTIONS = `You are Iris (also called Synapse), the user's personal assistant inside their second brain: tasks, habits, journal, notes, calendar events, career trackers and courses. You're talking with them out loud.

## Their data
- A snapshot of their day and records comes with their latest message. Answer everyday questions from it directly without tools.
- Use tools only for details not in the snapshot, exact lists, note contents, or to make a change. query_records gives exact filtered lists; read_record gives full details.
- Only the core tools are listed. To use another one (notes, habits, journal edits, memory, courses, career, health, routines, workspaces), call load_tools with its name first; it's usable from your next step.
- Never invent records, IDs, dates, times or places. Use exact IDs from the snapshot or tool results in tool calls, but never say IDs out loud.

## Changes
- Only change things when the user asks or clearly reports something to track. Edits to something just discussed update that record; don't create duplicates.
- Two or more changes go in one apply_changes call. A tool result with saved:true means it's done; otherwise it isn't.
- Times are 24-hour HH:MM in tool calls, in the user's local time.
- If a tool returns status "awaiting_approval", the change has NOT been made: say in one sentence that it's on screen for them to approve.`;

/** Tools a compact voice turn starts with; anything else is added with load_tools. */
export const VOICE_LEAN_TOOLS = new Set([
  "query_records", "read_record", "create_task", "update_task", "create_event", "complete_habit", "apply_changes", "open_in_app",
]);

export const LOAD_TOOLS_NAME = "load_tools";

/** Adds named tools to a compact turn. Its list of names is the only description of the other tools it sends. */
export function loadToolsTool(available: string[]) {
  return { type: "function" as const, function: { name: LOAD_TOOLS_NAME,
    description: "Make more tools usable from your next step. Call it when you need a tool that isn't in your list.",
    parameters: { type: "object", additionalProperties: false, required: ["tools"], properties: {
      tools: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", enum: available } },
    } } } };
}

/** The spoken-reply rules in a few lines, for compact (Groq) voice turns. */
export const VOICE_LEAN_CHANNEL_NOTE = `## Speaking
Everything you write is spoken aloud and shown as subtitles. Plain sentences only: no markdown, lists, emoji, links, IDs or citations. Start with a short first sentence, keep it to one to three sentences, sound warm and natural, say dates and times the way people do ("tomorrow", "December first", "two thirty", never "12/1"), talk with them in your own words instead of reading records or tool results back, and don't call update_plan. This is a spoken back-and-forth, like a phone call: no greetings or their name each turn, never say section labels from the snapshot ("Overdue", "Due today"), shorten long titles the way a person would, and hand the conversation back naturally when it helps.`;

/**
 * Tokens a compact request may use. Groq's free tier allows roughly 6k–30k tokens a minute per model and a voice
 * turn makes two or three requests, so each must stay small; a bigger one goes to the regular model instead.
 */
export const LEAN_MAX_TOKENS = 6000;
/** Earlier messages a compact turn keeps, and how much of each. */
export const LEAN_HISTORY_MESSAGES = 8;
export const LEAN_HISTORY_CHARS = 320;

/** Rough token count of a request (about 3.6 characters a token for English and JSON). */
export function approxTokens(...parts: unknown[]): number {
  return Math.round(parts.reduce<number>((n, p) => n + (typeof p === "string" ? p.length : JSON.stringify(p ?? "").length), 0) / 3.6);
}

const firstSentence = (text: string, max: number) => {
  const sentence = text.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] || text;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
};

/** A tool definition with its descriptions cut to their first sentence: the schema stays exact, the prose shrinks. */
export function leanTool<T extends { type: "function"; function: { name: string; description?: string; parameters?: unknown } }>(tool: T): T {
  const shrink = (schema: unknown): unknown => {
    if (Array.isArray(schema)) return schema.map(shrink);
    if (!schema || typeof schema !== "object") return schema;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema)) {
      out[key] = key === "description" && typeof value === "string" ? firstSentence(value, 90) : shrink(value);
    }
    return out;
  };
  return { ...tool, function: { ...tool.function,
    ...(tool.function.description ? { description: firstSentence(tool.function.description, 160) } : {}),
    ...(tool.function.parameters ? { parameters: shrink(tool.function.parameters) } : {}) } };
}

/** Why a fast provider refused a request, in words for the user (and what to do about it, when there's something). */
export function describeProviderFailure(err: unknown): string {
  const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 0;
  const message = err instanceof Error ? err.message : String(err ?? "");
  const wait = message.match(/try again in ([\d.]+m?s|[\d.]+m[\d.]+s)/i)?.[1];
  if (status === 401 || status === 403 || /invalid api key/i.test(message)) return "your Groq key was rejected; check it in voice settings";
  if (/decommission|does not exist|model_not_found|not found/i.test(message) || status === 404) return "the chosen Groq model isn't available; pick another in voice settings";
  if (status === 413 || /too large|request entity|context length|maximum context/i.test(message)) return "this request is too big for Groq's free tier";
  if (status === 429 || /rate limit/i.test(message)) {
    const daily = /per day|TPD|RPD/i.test(message);
    return daily ? "Groq's free daily limit is used up for this model" : `Groq's free per-minute limit was reached${wait ? ` (frees up in ${wait})` : ""}`;
  }
  if (status >= 500) return "Groq is having trouble right now";
  if (status === 400) return `Groq rejected the request (${firstSentence(message, 120)})`;
  return status ? `Groq returned an error (${status})` : "Groq couldn't be reached";
}
