import * as oidc from "openid-client";
import type { Env } from "./env";

export interface Identity {
  issuer: string;
  subject: string;
  name: string;
}

/** A sign-in that proved nobody's identity. The reason is safe to log. */
export class SignInRefused extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** The identity provider cannot be reached, or not with these settings. The message is safe to log. */
export class ProviderUnusable extends Error {}

/** Where to send someone to identify themselves, and what their browser must keep until they return to `callback`. */
export async function startSignIn(env: Env, callback: URL) {
  const provider = await identityProvider(env, callback);
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const destination = oidc.buildAuthorizationUrl(provider, {
    redirect_uri: callback.href,
    scope: "openid profile",
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: "S256",
    // People share phones, so never reuse the last Google account silently.
    prompt: "select_account",
  });
  return { destination, pending: [state, nonce, codeVerifier].join(".") };
}

/** The verified identity of the person who returned to `callback`. */
export async function finishSignIn(env: Env, callback: URL, pending = ""): Promise<Identity> {
  const [state, nonce, codeVerifier] = pending.split(".");
  if (!codeVerifier) throw new SignInRefused("this browser has no sign-in in progress");
  const provider = await identityProvider(env, callback);
  const tokens = await oidc
    .authorizationCodeGrant(provider, callback, {
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: codeVerifier,
      idTokenExpected: true,
    })
    .catch((error: unknown) => {
      // The message can quote tokens and personal details, so only the code goes further. A lost connection has none.
      if (error instanceof Error && "code" in error && typeof error.code === "string") throw new SignInRefused(error.code);
      throw error;
    });
  const { iss, sub, name } = tokens.claims()!; // idTokenExpected guarantees claims.
  return { issuer: iss, subject: sub, name: typeof name === "string" && name ? name : "Unnamed person" };
}

async function identityProvider(env: Env, callback: URL) {
  const issuer = new URL(env.OIDC_ISSUER);
  const isFixture = isThisComputer(issuer);
  if (isFixture && !(env.FIXTURE_SIGN_IN === "on" && isThisComputer(callback))) {
    throw new SignInRefused("fixture sign-in is off");
  }
  return oidc
    .discovery(issuer, env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET, undefined, {
      // Non-repudiation checks verify the ID token's signature, which the library otherwise leaves to TLS.
      execute: [...(isFixture ? [oidc.allowInsecureRequests] : []), oidc.enableNonRepudiationChecks],
    })
    .catch((error: Error) => {
      // Nobody has identified themselves yet, so there is nothing private to quote.
      throw new ProviderUnusable(`Cannot use the identity provider: ${error.message} (${error.cause ?? "no other cause"})`);
    });
}

function isThisComputer({ hostname }: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}
