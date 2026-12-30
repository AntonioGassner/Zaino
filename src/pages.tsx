import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { heaviestGrams, longestName, type Item } from "./inventory";
import type { Person } from "./sessions";

/** `personId` is whose page this is, or empty when nobody is signed in. Leave it out if the page doesn't tell. */
function Page({ title, personId, children }: { title: string; personId?: string; children: Child }) {
  return (
    <>
      {raw("<!doctype html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width" />
          <title>{title} · Zaino</title>
          <link rel="stylesheet" href="/style.css" />
          {personId !== undefined && <script src="/person.js" data-person={personId} />}
        </head>
        <body>
          <main>{children}</main>
        </body>
      </html>
    </>
  );
}

export function WelcomePage() {
  return (
    <Page title="Sign in" personId="">
      <h1>Zaino</h1>
      <p>Your gear, in one private inventory.</p>
      <SignInLink />
    </Page>
  );
}

export function SignInRefusedPage() {
  return (
    <Page title="Sign-in did not work">
      <InventoryLink />
      <h1>Sign-in did not work</h1>
      <p>You can try again. Anyone already signed in on this device still is.</p>
      <SignInLink />
    </Page>
  );
}

export function MessagePage({ title, text }: { title: string; text: string }) {
  return (
    <Page title={title}>
      <InventoryLink />
      <h1>{title}</h1>
      <p>{text}</p>
    </Page>
  );
}

function SignInLink() {
  return (
    <a class="button" href="/auth/sign-in">
      Sign in with Google
    </a>
  );
}

export function InventoryPage({ person, items }: { person: Person; items: Item[] }) {
  return (
    <Page title="Inventory" personId={person.id}>
      <h1>{person.name}'s inventory</h1>
      {items.length === 0 ? <p>No items yet</p> : <p>{totalWeight(items)}</p>}
      <ul class="items">
        {items.map((item) => (
          <li>
            <a href={`/items/${item.id}`}>
              <span>{item.name}</span>
              <span class="weight">{weight(item)}</span>
            </a>
          </li>
        ))}
      </ul>
      <a class="button" href="/items/new">
        Add an item
      </a>
      <form method="post" action="/auth/sign-out">
        <button class="quiet">Sign out</button>
      </form>
    </Page>
  );
}

export function NewItemPage(props: { person: Person; typed?: TypedItem; problem?: string }) {
  const { person, typed, problem } = props;
  return (
    <Page title="Add an item" personId={person.id}>
      <InventoryLink />
      <h1>Add an item</h1>
      <ItemForm action="/items" typed={typed} problem={problem} button="Add item">
        <input type="hidden" name="owner" value={person.id} />
        <input type="hidden" name="id" value={crypto.randomUUID()} />
      </ItemForm>
    </Page>
  );
}

export function ItemPage(props: { person: Person; item: Item; typed?: TypedItem; problem?: string }) {
  const { person, item, problem } = props;
  const typed = props.typed ?? { name: item.name, weight: item.weightGrams?.toString() };
  return (
    <Page title={item.name} personId={person.id}>
      <InventoryLink />
      <h1>{item.name}</h1>
      <dl>
        <dt>Owner</dt>
        <dd>{person.name}</dd>
        <dt>Weight</dt>
        <dd>{weight(item)}</dd>
      </dl>
      <h2>Edit item</h2>
      <ItemForm action={`/items/${item.id}`} typed={typed} problem={problem} button="Save changes" />
    </Page>
  );
}

function InventoryLink() {
  return (
    <nav>
      <a href="/">Inventory</a>
    </nav>
  );
}

/** The item form's fields as text, so that a rejected entry can be corrected. */
interface TypedItem {
  name?: unknown;
  weight?: unknown;
}

function ItemForm(props: { action: string; typed?: TypedItem; problem?: string; button: string; children?: Child }) {
  const { action, typed, problem, button, children } = props;
  return (
    // Browsers would otherwise suggest what one person typed to the next person on the same phone.
    <form method="post" action={action} autocomplete="off">
      {children}
      {problem && <p role="alert">{problem}</p>}
      <label>
        Name
        <input name="name" value={text(typed?.name)} required maxlength={longestName} />
      </label>
      <label>
        Weight in grams
        <input
          name="weight"
          value={text(typed?.weight)}
          type="number"
          min="1"
          max={heaviestGrams}
          placeholder="Leave empty if unknown"
        />
      </label>
      <button>{button}</button>
    </form>
  );
}

function text(field: unknown) {
  return typeof field === "string" ? field : "";
}

function weight({ weightGrams }: Item) {
  return weightGrams === null ? "Unknown weight" : `${weightGrams} g`;
}

function totalWeight(items: Item[]) {
  const known = items.reduce((total, item) => total + (item.weightGrams ?? 0), 0);
  const missing = items.filter((item) => item.weightGrams === null).length;
  return `${known} g known, ${missing} ${missing === 1 ? "weight" : "weights"} missing`;
}
