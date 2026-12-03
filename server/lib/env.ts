import defaults from "../../hosting/independent.json";

declare const process: { env: Record<string, string | undefined> };

/** Server configuration. Public Supabase settings fall back to the same defaults the web build uses. */
export function serverEnv() {
  const env = typeof process !== "undefined" ? process.env : {};
  return {
    supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL || defaults.supabaseUrl,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || defaults.supabasePublishableKey,
    /** `base64` or `version:base64[,version:base64…]`; the first entry encrypts, all entries decrypt (for rotation). */
    secretsKey: env.SYNAPSE_SECRETS_KEY || "",
    /** OAuth web client for Google Calendar and Gmail; both required to offer the connection. */
    googleClientId: env.GOOGLE_CLIENT_ID || "",
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || "",
    /** Optional fixed redirect URI; otherwise `<request origin>/connect/google`. */
    googleRedirectUri: env.GOOGLE_REDIRECT_URI || "",
    /** Bot token from @BotFather. Telegram features stay off without it and the service role key. */
    telegramBotToken: env.TELEGRAM_BOT_TOKEN || "",
    /** Server only. Finds which account a Telegram chat belongs to and starts a short session as that user. */
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || "",
    /**
     * Optional. The project's JWT secret (Project Settings > API > JWT secret). With it, scheduled jobs and webhooks
     * act as a user with a short token signed here instead of creating a sign-in session (four Auth requests each).
     */
    supabaseJwtSecret: env.SUPABASE_JWT_SECRET || "",
    /** Bearer token the scheduler must present to run reminders. */
    cronSecret: env.CRON_SECRET || "",
    /** Public origin Telegram posts to; Vercel supplies its production domain automatically. */
    /** Optional. Searches go straight to Exa (results come with each page's text) instead of the AI provider's plugin. */
    exaApiKey: env.EXA_API_KEY || "",
    /** Optional. Raises Jina Reader's limit; it reads JavaScript-built pages, bot-checked pages and PDFs. */
    jinaApiKey: env.JINA_API_KEY || "",
    /** Set to "off" to never send links to Jina Reader. */
    webReader: env.SYNAPSE_WEB_READER !== "off",
    publicAppUrl: env.PUBLIC_APP_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : ""),
  };
}
