import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { CookieOptions } from "hono/utils/cookie";
import type { Env } from "./env";
import { finishSignIn, ProviderUnusable, SignInRefused, startSignIn } from "./identity";
import { addItem, editItem, findItem, isItemId, listItems, readItemEntry, withoutPhoto } from "./inventory";
import { InventoryPage, ItemPage, MessagePage, NewItemPage, SignInRefusedPage, WelcomePage, WithoutPhotoPage } from "./pages";
import { closeSession, findSignedInPerson, openSession, sessionSeconds, type Person } from "./sessions";

const cookie = { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax" } satisfies CookieOptions;

type App = { Bindings: Env; Variables: { person: Person } };

const app = new Hono<App>();

app.use(
  csrf(),
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      imgSrc: ["'self'"],
      styleSrc: ["'self'"],
      scriptSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
    },
    // "no-referrer" would also hide the origin that csrf() checks.
    referrerPolicy: "same-origin",
  }),
);

// Phones are shared, so the back button must never bring back the last person's pages.
app.use(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.get("/", async (c) => {
  const person = await signedInPerson(c);
  if (!person) return c.html(<WelcomePage />);
  return c.html(<InventoryPage person={person} items={await listItems(c.env.DB, person)} />);
});

app.use("/items/*", async (c, next) => {
  const person = await signedInPerson(c);
  if (!person) return c.html(<WelcomePage />, 401);
  c.set("person", person);
  await next();
});

app.get("/items/new", (c) => c.html(<NewItemPage person={c.var.person} />));

app.post("/items", async (c) => {
  const { person } = c.var;
  const form = await c.req.parseBody();
  // Someone else may have signed in since the form was opened, and must not receive its item.
  if (form.owner !== person.id || !isItemId(form.id)) {
    return c.html(<MessagePage title="Nothing was saved" text="Open your inventory and add the item again." />, 409);
  }
  const entry = await readItemEntry(form);
  if ("problem" in entry) return c.html(<NewItemPage person={person} typed={form} problem={entry.problem} />, 400);
  await addItem(c.env, person, form.id, entry);
  return c.redirect(`/items/${form.id}`, 303);
});

app.get("/items/without-photo", async (c) => {
  const { person } = c.var;
  return c.html(<WithoutPhotoPage person={person} items={withoutPhoto(await listItems(c.env.DB, person))} />);
});

app.get("/items/:id", async (c) => {
  const item = await findItem(c.env.DB, c.var.person, c.req.param("id"));
  return item ? c.html(<ItemPage person={c.var.person} item={item} />) : c.notFound();
});

app.get("/items/:id/photo", async (c) => {
  // A tab with only the image could not stop showing it when someone else signs in. The item's page does.
  if (c.req.header("Sec-Fetch-Dest") === "document") return c.redirect(`/items/${c.req.param("id")}`, 303);
  const item = await findItem(c.env.DB, c.var.person, c.req.param("id"));
  if (!item?.photoKey) return c.notFound();
  const photo = await c.env.PHOTOS.get(item.photoKey);
  if (!photo) throw new Error("The item's photo is missing from storage");
  return c.body(photo.body, 200, { "Content-Type": "image/jpeg" });
});

app.post("/items/:id", async (c) => {
  const item = await findItem(c.env.DB, c.var.person, c.req.param("id"));
  if (!item) return c.notFound();
  const form = await c.req.parseBody();
  const entry = await readItemEntry(form);
  if ("problem" in entry) {
    return c.html(<ItemPage person={c.var.person} item={item} typed={form} problem={entry.problem} />, 400);
  }
  await editItem(c.env, c.var.person, item.id, entry);
  return c.redirect(`/items/${item.id}`, 303);
});

app.get("/auth/sign-in", async (c) => {
  const { destination, pending } = await startSignIn(c.env, new URL("/auth/callback", c.req.url));
  setCookie(c, "sign-in", pending, { ...cookie, maxAge: 600 });
  return c.redirect(destination.href, 303);
});

app.get("/auth/callback", async (c) => {
  const identity = await finishSignIn(c.env, new URL(c.req.url), deleteCookie(c, "sign-in", cookie));
  await endSession(c);
  setCookie(c, "session", await openSession(c.env.DB, identity), { ...cookie, maxAge: sessionSeconds });
  return c.redirect("/", 303);
});

app.post("/auth/sign-out", async (c) => {
  await endSession(c);
  return c.redirect("/", 303);
});

app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  if (error instanceof SignInRefused) {
    console.warn(`Sign-in refused: ${error.reason}`);
    return c.html(<SignInRefusedPage />, 403);
  }
  console.error(describeFailure(error));
  return c.html(<MessagePage title="Something went wrong" text="Go back and try again." />, 500);
});

app.notFound((c) => c.html(<MessagePage title="Not found" text="There is nothing here that you can see." />, 404));

/** Error messages can quote what someone typed. Only the database's and ProviderUnusable's are known not to. */
function describeFailure(error: Error) {
  const isSafe = error instanceof ProviderUnusable || error.message.startsWith("D1_ERROR");
  const cause = isSafe ? error.message : error.name;
  const frames = error.stack?.match(/^\s+at .*$/gm) ?? [];
  return [cause, ...frames].join("\n");
}

async function endSession(c: Context<App>) {
  const token = deleteCookie(c, "session", cookie);
  if (token) await closeSession(c.env.DB, token);
}

async function signedInPerson(c: Context<App>) {
  const token = getCookie(c, "session", "host");
  return token ? findSignedInPerson(c.env.DB, token) : null;
}

export default app;
