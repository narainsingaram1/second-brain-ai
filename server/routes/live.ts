import { productionDeps, providerKey, type Deps } from "../lib/context";
import { HttpError, json, route } from "../lib/http";

/** Google's endpoint for short-lived Live API tokens (v1beta is the only version that issues them). */
export const LIVE_TOKEN_URL = "https://generativelanguage.googleapis.com/v1beta/auth_tokens";
/** A token opens one session within a minute, and that session (with its reconnections) can last this long. */
const TOKEN_LIFETIME_MS = 30 * 60_000;
const NEW_SESSION_WINDOW_MS = 60_000;

/**
 * Mints an ephemeral Gemini Live token from the user's stored Google AI Studio key, so the browser can open a Live
 * voice session over a WebSocket without ever holding the key. Each token starts a single session and expires in
 * thirty minutes; the app asks for a new one whenever it reconnects.
 */
export function liveHandlers(deps: Deps = productionDeps, upstream: typeof fetch = (...args) => fetch(...args)) {
  return {
    POST: route(async request => {
      const { store } = await deps.caller(request);
      const key = await providerKey(deps, store);
      const now = Date.now();
      const response = await upstream(LIVE_TOKEN_URL, {
        method: "POST",
        signal: request.signal,
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          uses: 1,
          expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString(),
          newSessionExpireTime: new Date(now + NEW_SESSION_WINDOW_MS).toISOString(),
        }),
      });
      const body = await response.json().catch(() => ({})) as { name?: unknown; error?: { message?: unknown } };
      if (!response.ok || typeof body.name !== "string" || !body.name) {
        // An OpenRouter or other provider's key is refused by Google: say what Live needs rather than echoing Google.
        if (response.status === 400 || response.status === 401 || response.status === 403)
          throw new HttpError(400, "Live voice needs a Google AI Studio key. Add one in Settings, with Google AI Studio as the provider.");
        throw new HttpError(502, "Google could not start a Live voice session right now. Try again in a moment.");
      }
      return json({ token: body.name, expireTime: new Date(now + TOKEN_LIFETIME_MS).toISOString() });
    }),
  };
}

export const { POST } = liveHandlers();
