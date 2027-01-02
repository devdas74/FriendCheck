export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ENVIRONMENT?: string;
  SITE_ORIGIN?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_REQUIRED?: string;
  ALLOWED_TURNSTILE_HOSTNAMES?: string;
  TURNSTILE_VERIFY_URL?: string;
  SUPPORT_ADMIN_KEY?: string;
  ADMIN_ACCESS_KEY?: string;
}

export type PagesContext<
  Params extends Record<string, string> = Record<string, string>,
> = EventContext<Env, Extract<keyof Params, string>, unknown>;
