import { initialize, startApp, temporaryState } from "./support/app.ts";
import { addItemDirectly, expect, redPhoto, signInDirectly, testWithoutApp as test } from "./support/test.ts";

test("Ada reopens the same inventory after the app restarts", async ({ provider, playwright }) => {
  using state = temporaryState();
  initialize(state.path);
  let lamp: string;
  {
    await using app = await startApp(state.path, provider);
    const ada = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(ada, "Ada");
    lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  }

  await using app = await startApp(state.path, provider);
  const ada = await playwright.request.newContext({ baseURL: app.url });
  const inventory = await signInDirectly(ada, "Ada");

  expect(await inventory.text()).toMatch(/Ada&#39;s inventory.*0 g known, 1 weight missing.*Example lamp/s);
  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*Unknown weight/s);
  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(redPhoto.buffer);
});

test("without turning on test mode a fixture identity cannot sign in", async ({ provider, request }) => {
  using state = temporaryState();
  await using app = await startApp(state.path, provider, { FIXTURE_SIGN_IN: undefined });

  const start = await request.get(`${app.url}/auth/sign-in`, { maxRedirects: 0 });
  const callback = await request.get(`${app.url}/auth/callback?code=adas-code&state=ada`, {
    headers: { cookie: "__Host-sign-in=ada.ada.ada" },
  });

  for (const refusal of [start, callback]) {
    expect(refusal.status()).toBe(403);
    expect(await refusal.text()).toContain("Sign-in did not work");
    expect(await refusal.text()).not.toMatch(/adas-code|disposable-local-secret|fixture/);
  }
  await expect.poll(app.log).toContain("Sign-in refused: fixture sign-in is off");
});

test("an unexpected failure is logged by cause and hides everything else", async ({ provider, playwright }) => {
  using state = temporaryState();
  await using app = await startApp(state.path, provider);
  const visitor = await playwright.request.newContext({ baseURL: app.url });

  const failure = await signInDirectly(visitor, "Ada");

  expect(failure.status()).toBe(500);
  expect(await failure.text()).toContain("Something went wrong");
  expect(await failure.text()).not.toMatch(/D1_ERROR|Ada/);
  await expect.poll(app.log).toContain("D1_ERROR: no such table");
  expect(app.log()).not.toContain(new URL(failure.url()).searchParams.get("code"));
});

for (const [problem, changes, cause] of [
  ["is not running", { OIDC_ISSUER: "http://localhost:1" }, "Cannot use the identity provider"],
  ["has no client ID", { OIDC_CLIENT_ID: undefined }, '"clientId" must be'],
] as const) {
  test(`a provider that ${problem} is reported as a failure with its cause, not as a refused identity`, async ({
    provider,
    request,
  }) => {
    using state = temporaryState();
    await using app = await startApp(state.path, provider, changes);

    const failure = await request.get(`${app.url}/auth/sign-in`);

    expect(failure.status()).toBe(500);
    expect(await failure.text()).not.toMatch(/identity provider|clientId/);
    await expect.poll(app.log).toContain(cause);
    expect(app.log()).not.toContain("Sign-in refused");
  });
}
