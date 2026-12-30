/** The bindings and settings in wrangler.jsonc and .dev.vars. */
export interface Env {
  DB: D1Database;
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  FIXTURE_SIGN_IN: string;
}
