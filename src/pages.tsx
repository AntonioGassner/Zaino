import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import {
  availability,
  conditions,
  heaviestGrams,
  highestCount,
  longestText,
  withoutPhoto,
  type Condition,
  type Item,
} from "./inventory";
import { chosenItems, type Kit } from "./kits";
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
  const missingPhotos = withoutPhoto(items).length;
  return (
    <Page title="Inventory" personId={person.id}>
      <h1>{person.name}'s inventory</h1>
      {items.length === 0 ? <p>No items yet</p> : <p>{totalWeight(items)}</p>}
      <nav>
        <a href="/kits">Kits</a>
        {missingPhotos > 0 && <a href="/items/without-photo">Without a photo ({missingPhotos})</a>}
      </nav>
      <ItemList items={items} />
      <a class="button" href="/items/new">
        Add an item
      </a>
      <form method="post" action="/auth/sign-out">
        <button class="quiet">Sign out</button>
      </form>
    </Page>
  );
}

export function WithoutPhotoPage({ person, items }: { person: Person; items: Item[] }) {
  return (
    <Page title="Items without a photo" personId={person.id}>
      <InventoryLink />
      <h1>Items without a photo</h1>
      {items.length === 0 && <p>Every item has a photo</p>}
      <ItemList items={items} />
    </Page>
  );
}

function ItemList({ items }: { items: Item[] }) {
  return (
    <ul class="items">
      {items.map((item) => (
        <li>
          <a href={`/items/${item.id}`}>
            <ItemSummary item={item} />
          </a>
        </li>
      ))}
    </ul>
  );
}

function ItemSummary({ item }: { item: Item }) {
  return (
    <>
      {item.photoKey ? <img class="thumbnail" src={photoPath(item)} alt="" loading="lazy" /> : <span class="thumbnail" />}
      <span class="name">
        {item.name}
        <small>{setsApart(item)}</small>
      </span>
      <span class="weight">{weight(item)}</span>
    </>
  );
}

export function NewItemPage(props: { person: Person; typed?: TypedItem; problem?: string }) {
  const { person, typed, problem } = props;
  return (
    <Page title="Add an item" personId={person.id}>
      <InventoryLink />
      <h1>Add an item</h1>
      <ItemForm action="/items" typed={typed} problem={problem} button="Add item">
        <NewRecordFields owner={person} />
      </ItemForm>
    </Page>
  );
}

/** Whose record the form makes, and an identifier that lets it be sent twice without making two. */
function NewRecordFields({ owner }: { owner: Person }) {
  return (
    <>
      <input type="hidden" name="owner" value={owner.id} />
      <input type="hidden" name="id" value={crypto.randomUUID()} />
    </>
  );
}

/** What the `Change` of a form consists of. */
function ChangeFields({ seen }: { seen: unknown }) {
  return (
    <>
      <input type="hidden" name="seen" value={text(seen)} />
      <input type="hidden" name="change" value={crypto.randomUUID()} />
    </>
  );
}

export function ItemPage(props: { person: Person; item: Item; typed?: TypedItem; problem?: string }) {
  const { person, item, problem } = props;
  const typed = props.typed ?? {
    name: item.name,
    count: item.count.toString(),
    weight: item.weightGrams?.toString(),
    distinction: item.distinction,
    condition: item.condition,
    holder: item.holder && "owner",
    location: item.location,
    seen: item.lastChange,
  };
  return (
    <Page title={item.name} personId={person.id}>
      <InventoryLink />
      <h1>{item.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {item.photoKey && <img class="photo" src={photoPath(item)} alt={`Photo of ${item.name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{person.name}</dd>
        <dt>Last recorded holder</dt>
        <dd>{item.holder ?? "Unknown"}</dd>
        <dt>Location</dt>
        <dd>{item.location ?? "Unknown"}</dd>
        <dt>Condition</dt>
        <dd>{item.condition ? conditionNames[item.condition] : "Unknown"}</dd>
        <dt>Availability</dt>
        <dd>{availability(item)}</dd>
        <dt>Last checked</dt>
        <dd>{item.lastCheckedAt ? <Day seconds={item.lastCheckedAt} /> : "No sighting confirmed"}</dd>
        {item.distinction && (
          <>
            <dt>Sets it apart</dt>
            <dd>{item.distinction}</dd>
          </>
        )}
        <dt>Count</dt>
        <dd>{item.count}</dd>
        <dt>Weight</dt>
        <dd>
          {item.count > 1 && item.weightGrams !== null && `${item.weightGrams} g each, `}
          {weight(item)}
          {item.count > 1 && item.weightGrams !== null && " together"}
        </dd>
      </dl>
      <form method="post" action={`/items/${item.id}/sighting`}>
        <button class="quiet">I have just seen it and its details are right</button>
      </form>
      {item.count > 1 && (
        <>
          <h2>Split off pieces</h2>
          <form method="post" action={`/items/${item.id}/split`} autocomplete="off">
            <input type="hidden" name="id" value={crypto.randomUUID()} />
            <label>
              How many to split off
              <input name="pieces" value="1" type="number" min="1" max={item.count - 1} required />
            </label>
            <DifferenceFields typed={item} />
            <button>Split off</button>
          </form>
        </>
      )}
      <h2>Edit item</h2>
      <ItemForm action={`/items/${item.id}`} typed={typed} button="Save changes">
        <ChangeFields seen={typed.seen} />
      </ItemForm>
    </Page>
  );
}

export function KitsPage({ person, kits }: { person: Person; kits: Pick<Kit, "id" | "name">[] }) {
  return (
    <Page title="Kits" personId={person.id}>
      <InventoryLink />
      <h1>Kits</h1>
      {kits.length === 0 && <p>No kits yet</p>}
      <ul class="items">
        {kits.map(({ id, name }) => (
          <li>
            <a href={`/kits/${id}`}>{name}</a>
          </li>
        ))}
      </ul>
      <a class="button" href="/kits/new">
        Make a kit
      </a>
    </Page>
  );
}

export function NewKitPage(props: { person: Person; items: Item[]; typed?: Record<string, unknown>; problem?: string }) {
  const { person, items, typed = {}, problem } = props;
  return (
    <Page title="Make a kit" personId={person.id}>
      <KitsLink />
      <h1>Make a kit</h1>
      <KitForm action="/kits" name={typed.name} chosen={chosenItems(typed)} items={items} problem={problem} button="Make kit">
        <NewRecordFields owner={person} />
      </KitForm>
    </Page>
  );
}

/** `items` is the owner's whole inventory, from which the form chooses. */
export function KitPage(props: { person: Person; kit: Kit; items: Item[]; typed?: Record<string, unknown>; problem?: string }) {
  const { person, kit, items, typed, problem } = props;
  const packed = items.filter(({ id }) => kit.itemIds.includes(id));
  return (
    <Page title={kit.name} personId={person.id}>
      <KitsLink />
      <h1>{kit.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {packed.length === 0 ? <p>Nothing in this kit yet</p> : <p>{totalWeight(packed)}</p>}
      <ItemList items={packed} />
      <h2>Change kit</h2>
      <KitForm
        action={`/kits/${kit.id}`}
        name={typed ? typed.name : kit.name}
        chosen={typed ? chosenItems(typed) : kit.itemIds}
        items={items}
        button="Save changes"
      >
        <ChangeFields seen={typed ? typed.seen : kit.lastChange} />
      </KitForm>
    </Page>
  );
}

function KitForm(props: {
  action: string;
  name: unknown;
  chosen: unknown[];
  items: Item[];
  problem?: string;
  button: string;
  children?: Child;
}) {
  const { action, name, chosen, items, problem, button, children } = props;
  return (
    <form method="post" action={action} autocomplete="off">
      {children}
      {problem && <p role="alert">{problem}</p>}
      <NameField value={name} />
      <fieldset class="items">
        <legend>What is in it</legend>
        {items.map((item) => (
          <label>
            <input type="checkbox" name="items[]" value={item.id} checked={chosen.includes(item.id)} />
            <ItemSummary item={item} />
          </label>
        ))}
      </fieldset>
      <button>{button}</button>
    </form>
  );
}

function KitsLink() {
  return (
    <nav>
      <a href="/">Inventory</a>
      <a href="/kits">Kits</a>
    </nav>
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
  count?: unknown;
  weight?: unknown;
  distinction?: unknown;
  condition?: unknown;
  holder?: unknown;
  location?: unknown;
  /** The item's `lastChange` when the form was opened. */
  seen?: unknown;
}

function ItemForm(props: { action: string; typed?: TypedItem; problem?: string; button: string; children?: Child }) {
  const { action, typed, problem, button, children } = props;
  return (
    // Browsers would otherwise suggest what one person typed to the next person on the same phone.
    <form method="post" action={action} enctype="multipart/form-data" autocomplete="off">
      {children}
      {problem && <p role="alert">{problem}</p>}
      <NameField value={typed?.name} />
      <label>
        How many identical pieces
        <input name="count" value={text(typed?.count ?? "1")} type="number" min="1" max={highestCount} required />
      </label>
      <label>
        Weight in grams of one piece
        <input
          name="weight"
          value={text(typed?.weight)}
          type="number"
          min="1"
          max={heaviestGrams}
          placeholder="Leave empty if unknown"
        />
      </label>
      <DifferenceFields typed={typed} />
      <label>
        Who has it
        <select name="holder">
          <option value="">Unknown</option>
          <option value="owner" selected={typed?.holder === "owner"}>
            I have it
          </option>
        </select>
      </label>
      <label>
        Where it is
        <input name="location" value={text(typed?.location)} maxlength={longestText} placeholder="Leave empty if unknown" />
      </label>
      <label>
        Photo
        {/* photo.js enables it, so that no photo leaves the phone at full size or with its location. */}
        <input name="photo" type="file" accept="image/*" disabled />
      </label>
      <button>{button}</button>
      <script src="/photo.js" />
    </form>
  );
}

function NameField({ value }: { value: unknown }) {
  return (
    <label>
      Name
      <input
        name="name"
        value={text(value)}
        required
        maxlength={longestText}
        // The server refuses a blank name too, but its answer cannot give back a chosen photo.
        pattern=".*\S.*"
        title="Not only spaces"
      />
    </label>
  );
}

function DifferenceFields({ typed }: { typed?: TypedItem }) {
  return (
    <>
      <label>
        What sets it apart from similar gear
        <input
          name="distinction"
          value={text(typed?.distinction)}
          maxlength={longestText}
          placeholder="Such as 60 m, dynamic"
        />
      </label>
      <label>
        Condition
        <select name="condition">
          <option value="">Unknown</option>
          {conditions.map((condition) => (
            <option value={condition} selected={typed?.condition === condition}>
              {conditionNames[condition]}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

const conditionNames: Record<Condition, string> = { good: "Good", worn: "Worn", broken: "Broken", spoiled: "Spoiled" };

/** What tells the item apart from others with the same name. */
function setsApart({ count, distinction, condition }: Item) {
  return [count > 1 && `${count} pieces`, distinction, condition && conditionNames[condition]].filter(Boolean).join(" · ");
}

function Day({ seconds }: { seconds: number }) {
  const moment = new Date(seconds * 1000).toISOString();
  return (
    <>
      <time datetime={moment}>{moment.slice(0, 10)} UTC</time>
      <script src="/time.js" />
    </>
  );
}

function photoPath({ id }: Item) {
  return `/items/${id}/photo`;
}

function text(field: unknown) {
  return typeof field === "string" ? field : "";
}

/** The weight of all the item's pieces. */
function weight({ count, weightGrams }: Item) {
  return weightGrams === null ? "Unknown weight" : `${count * weightGrams} g`;
}

function totalWeight(items: Item[]) {
  const known = items.reduce((total, item) => total + item.count * (item.weightGrams ?? 0), 0);
  const missing = items.reduce((total, item) => total + (item.weightGrams === null ? item.count : 0), 0);
  return `${known} g known, ${missing} ${missing === 1 ? "weight" : "weights"} missing`;
}
