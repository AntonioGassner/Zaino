import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseEnv } from "node:util";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const people = ["Ada", "Bo", "Cy", "Dia"] as const;
export type Person = (typeof people)[number];

/** One thing wrong with an otherwise valid identity. */
export const flaws = ["signature", "issuer", "audience", "nonce", "expiry"] as const;
export type Flaw = (typeof flaws)[number];

/** The committed settings that connect a local app to this provider. */
export const exampleSettings = parseEnv(readFileSync(".dev.vars.example", "utf8"));

export type Provider = Awaited<ReturnType<typeof startProvider>>;

/** A disposable OpenID Connect provider for fictional people only. */
export async function startProvider(port = 0) {
  const signing = await generateKeyPair("RS256");
  const stranger = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(signing.publicKey)), kid: "local", alg: "RS256", use: "sig" };
  const requests = new Map<string, URLSearchParams>();
  let generation = "";
  const subjectOf = (person: string) => `${person}${generation}`;

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, issuer);
    const json = (status: number, body: object) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };

    if (url.pathname === "/.well-known/openid-configuration") {
      json(200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    } else if (url.pathname === "/keys") {
      json(200, { keys: [key] });
    } else if (url.pathname === "/authorize" && !url.searchParams.has("person")) {
      response.writeHead(200, { "content-type": "text/html" });
      const choice = (person: Person) => {
        const chosen = new URL(url);
        chosen.searchParams.set("person", person);
        return `<p><a href="${chosen.href.replaceAll("&", "&amp;")}">${person}</a></p>`;
      };
      response.end(
        `<!doctype html><meta name="viewport" content="width=device-width"><title>Local identity provider</title>` +
          `<h1>Who is signing in?</h1>${people.map(choice).join("")}`,
      );
    } else if (url.pathname === "/authorize") {
      const code = randomUUID();
      requests.set(code, url.searchParams);
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.searchParams.set("code", code);
      callback.searchParams.set("state", url.searchParams.get("state")!);
      response.writeHead(303, { location: callback.href }).end();
    } else if (url.pathname === "/token") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const form = new URLSearchParams(body);
      const code = form.get("code") ?? "";
      const authorized = requests.get(code);
      requests.delete(code);
      const verified =
        authorized &&
        form.get("client_id") === exampleSettings.OIDC_CLIENT_ID &&
        form.get("client_secret") === exampleSettings.OIDC_CLIENT_SECRET &&
        form.get("redirect_uri") === authorized.get("redirect_uri") &&
        authorized.get("code_challenge") ===
          createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!verified) return json(400, { error: "invalid_grant" });

      const person = authorized.get("person")!;
      const flaw = authorized.get("flaw");
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({
        name: person,
        nonce: flaw === "nonce" ? "another-nonce" : authorized.get("nonce"),
      })
        .setProtectedHeader({ alg: "RS256", kid: key.kid })
        .setIssuer(flaw === "issuer" ? "https://accounts.example.com" : issuer)
        .setAudience(flaw === "audience" ? "another-app" : exampleSettings.OIDC_CLIENT_ID!) // The example sets it.
        .setSubject(subjectOf(person))
        .setIssuedAt(flaw === "expiry" ? now - 7200 : now)
        .setExpirationTime(flaw === "expiry" ? now - 3600 : now + 3600)
        .sign(flaw === "signature" ? stranger.privateKey : signing.privateKey);
      json(200, { access_token: randomUUID(), token_type: "Bearer", id_token: idToken });
    } else {
      json(404, { error: "not_found" });
    }
  });

  await new Promise<void>((resolve) => server.listen(port, "localhost", resolve));
  const issuer = `http://localhost:${(server.address() as AddressInfo).port}`;
  return {
    issuer,
    /** How the app knows the person. */
    subjectOf,
    /** From now on everyone is a person the app has never seen. */
    replacePeople() {
      generation = `-${randomUUID()}`;
    },
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

if (import.meta.main) {
  const { issuer } = await startProvider(Number(new URL(exampleSettings.OIDC_ISSUER!).port)); // The example sets it.
  console.log(`Disposable identity provider for ${people.join(", ")}: ${issuer}`);
}
