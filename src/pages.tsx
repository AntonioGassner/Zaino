import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Agent } from "./agents";
import {
  availability,
  conditions,
  heaviestGrams,
  highestCount,
  holderOf,
  lentCount,
  longestText,
  onHand,
  totalWeight,
  withoutPhoto,
  type Condition,
  type Item,
} from "./inventory";
import { chosenItems, type Kit } from "./kits";
import { groupByHolder, type BorrowedGear } from "./loans";
import type { LenderNote } from "./notes";
import type { OpenRequest } from "./requests";
import type { Person } from "./sessions";
import { canManage, pathOf, personalSpace, sharedRoles, type Member, type SharedRole, type Space } from "./spaces";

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

export function InventoryPage({ person, owner, items }: { person: Person; owner: Space; items: Item[] }) {
  const isOwn = owner.kind === "personal";
  const missingPhotos = withoutPhoto(items).length;
  return (
    <Page title={isOwn ? "Inventory" : owner.name} personId={person.id}>
      {!isOwn && <SpacesLink />}
      <h1>{isOwn ? `${owner.name}'s inventory` : owner.name}</h1>
      {items.length === 0 ? <p>No items yet</p> : <p>{weights(items)}</p>}
      <nav>
        <a href={`${pathOf(owner)}/kits`}>Kits</a>
        <a href={`${pathOf(owner)}/notes`}>Lender notes</a>
        <a href={`${pathOf(owner)}/lent`}>Lent gear</a>
        {isOwn && <a href="/borrowed">Borrowed gear</a>}
        {isOwn && <a href="/spaces">Associations and stashes</a>}
        {isOwn && <a href="/agents">Agents</a>}
        {owner.role === "administrator" && <a href={`${pathOf(owner)}/access`}>Access</a>}
        {missingPhotos > 0 && <a href={`${pathOf(owner)}/items/without-photo`}>Without a photo ({missingPhotos})</a>}
      </nav>
      <ItemList items={items} />
      {canManage(owner) && (
        <a class="button" href={`${pathOf(owner)}/items/new`}>
          Add an item
        </a>
      )}
      {isOwn && (
        <form method="post" action="/auth/sign-out">
          <button class="quiet">Sign out</button>
        </form>
      )}
    </Page>
  );
}

export function SpacesPage({ person, spaces }: { person: Person; spaces: Space[] }) {
  return (
    <Page title="Associations and stashes" personId={person.id}>
      <InventoryLink />
      <h1>Associations and stashes</h1>
      {spaces.length === 0 && <p>Nobody has given you access to one yet</p>}
      <ul class="items">
        {spaces.map((space) => (
          <li>
            <a href={pathOf(space)}>
              <span class="name">
                {space.name}
                <small>
                  {space.kind === "stash" ? "Stash" : "Association"} · {roleNames[space.role as SharedRole /* never one's own */]}
                </small>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <h2>Your personal code</h2>
      <p>Give this code to an administrator who gives you access, or to someone who lends or hands you gear. It does not open your inventory.</p>
      <p>
        <code>{person.id}</code>
      </p>
    </Page>
  );
}

export function StashPage({ person, stash }: { person: Person; stash: Space }) {
  return (
    <Page title={stash.name} personId={person.id}>
      <SpacesLink />
      <h1>{stash.name}</h1>
      {stash.role === "administrator" && (
        <nav>
          <a href={`${pathOf(stash)}/access`}>Access</a>
        </nav>
      )}
      <p>Zaino cannot record yet what is kept in a stash.</p>
    </Page>
  );
}

export function AccessPage(props: {
  person: Person;
  space: Space;
  members: Member[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, space, members, typed, problem } = props;
  return (
    <Page title={`Access to ${space.name}`} personId={person.id}>
      <InventoryLink owner={space} />
      <h1>Access to {space.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      <ul class="items">
        {members.map((member) => (
          <li>
            {member.name}
            <small>{roleNames[member.role]}</small>
            <small>
              Personal code <code>{member.id}</code>
            </small>
            <form method="post" action={`${pathOf(space)}/access/revoke`}>
              <input type="hidden" name="person" value={member.id} />
              <button class="quiet">Revoke access of {member.name}</button>
            </form>
          </li>
        ))}
      </ul>
      <h2>Give access</h2>
      <form method="post" action={`${pathOf(space)}/access`} autocomplete="off">
        <label>
          Personal code
          <input name="person" value={text(typed?.person)} required placeholder="From their Associations and stashes page" />
        </label>
        <label>
          Role
          <select name="role">
            {sharedRoles.map((role) => (
              <option value={role} selected={typed?.role === role}>
                {roleNames[role]}
              </option>
            ))}
          </select>
        </label>
        <button>Give access</button>
      </form>
    </Page>
  );
}

export function AgentsPage(props: { person: Person; agents: Agent[]; requests: OpenRequest[]; problem?: string }) {
  const { person, agents, requests, problem } = props;
  return (
    <Page title="Agents" personId={person.id}>
      <InventoryLink />
      <h1>Agents</h1>
      <p>An agent is a program that reads and changes in Zaino what you can, through MCP.</p>
      {problem && <p role="alert">{problem}</p>}
      {requests.length > 0 && (
        <>
          <h2>Waiting for you</h2>
          <p>Confirm only what you want. Nothing changes until then.</p>
          <ul class="items">
            {requests.map((request) => (
              <li>
                <RequestSummary request={request} />
                <form method="post" action={`/agents/requests/${request.id}/confirm`}>
                  <button>Confirm</button>
                </form>
                <form method="post" action={`/agents/requests/${request.id}/refuse`}>
                  <button class="quiet">Refuse</button>
                </form>
              </li>
            ))}
          </ul>
          <h2>Connected agents</h2>
        </>
      )}
      {agents.length === 0 && <p>No agent is connected</p>}
      <ul class="items">
        {agents.map(({ id, name, expiresAt }) => (
          <li>
            {name}
            <small>
              Works until <Day seconds={expiresAt} />
            </small>
            <form method="post" action={`/agents/${id}/disconnect`}>
              <button class="quiet">Disconnect {name}</button>
            </form>
          </li>
        ))}
      </ul>
      <h2>Connect an agent</h2>
      <form method="post" action="/agents" autocomplete="off">
        <NewRecordFields owner={personalSpace(person)} />
        <NameField value="" />
        <button>Connect</button>
      </form>
    </Page>
  );
}

function RequestSummary({ request }: { request: OpenRequest }) {
  const agent = <b>{request.agent}</b>;
  if (request.kind === "owner") {
    const { item, owner, right } = request;
    return (
      <>
        {agent} asks to correct the owner of <b>{item.name}</b> from <b>{owner.name}</b> to <b>{right.name}</b>
        <small>{setsApart(item)}</small>
        <a href={`/items/${item.id}`}>See this item</a>
      </>
    );
  }
  const { space, candidate } = request;
  return (
    <>
      {request.kind === "grant" ? (
        <>
          {agent} asks to give <b>{candidate.name}</b> access to <b>{space.name}</b>
          <small>As {roleNames[request.role]}</small>
        </>
      ) : (
        <>
          {agent} asks to revoke <b>{candidate.name}</b>'s access to <b>{space.name}</b>
        </>
      )}
      <small>Now: {candidate.role ? roleNames[candidate.role] : "No access"}</small>
      <small>
        Personal code <code>{candidate.id}</code>
      </small>
    </>
  );
}

export function AgentKeyPage({ person, name, address, agentKey }: { person: Person; name: string; address: string; agentKey: string }) {
  return (
    <Page title={`Connect ${name}`} personId={person.id}>
      <InventoryLink>
        <a href="/agents">Agents</a>
      </InventoryLink>
      <h1>Connect {name}</h1>
      <p>
        Give the agent this address and this key, which it sends as a bearer token. Whoever has the key can read and change
        what you can. Zaino shows it only now.
      </p>
      <dl>
        <dt>Address</dt>
        <dd>
          <code>{address}</code>
        </dd>
        <dt>Key</dt>
        <dd>
          <code>{agentKey}</code>
        </dd>
      </dl>
    </Page>
  );
}

const roleNames: Record<SharedRole, string> = { administrator: "Administrator", contributor: "Contributor" };

export function WithoutPhotoPage({ person, owner, items }: { person: Person; owner: Space; items: Item[] }) {
  return (
    <Page title="Items without a photo" personId={person.id}>
      <InventoryLink owner={owner} />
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
  return <GearSummary gear={item} path={`/items/${item.id}`} loan={lentTo(item)} />;
}

/** `path` is the gear's page, and `loan` says who else has or owns it. */
function GearSummary({ gear, path, loan }: { gear: Gear; path: string; loan?: string }) {
  return (
    <>
      {gear.photoKey ? <img class="thumbnail" src={`${path}/photo`} alt="" loading="lazy" /> : <span class="thumbnail" />}
      <span class="name">
        {gear.name}
        <small>{[setsApart(gear), loan].filter(Boolean).join(" · ")}</small>
      </span>
      <span class="weight">{weight(gear)}</span>
    </>
  );
}

/** Undefined when none of the item is lent. */
function lentTo(item: Item) {
  if (item.loans.length === 0) return undefined;
  const holders = [...new Set(item.loans.map(({ holder }) => holder))].join(", ");
  return item.count === 1 ? `Lent to ${holders}` : `${lentCount(item)} lent to ${holders}`;
}

export function LentPage({ person, owner, items }: { person: Person; owner: Space; items: Item[] }) {
  const groups = groupByHolder(items);
  return (
    <Page title="Lent gear" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Lent gear by holder</h1>
      {groups.length === 0 && <p>Nothing is lent</p>}
      {groups.map(({ holder, lent }) => (
        <>
          <h2>{holder}</h2>
          <ul class="items">
            {lent.map(({ item, loan }) => (
              <li>
                <a href={`/items/${item.id}`}>
                  <GearSummary gear={{ ...item, count: loan.count }} path={`/items/${item.id}`} />
                </a>
                <small>
                  Lent since <Day seconds={loan.lentAt} />
                </small>
              </li>
            ))}
          </ul>
        </>
      ))}
    </Page>
  );
}

export function BorrowedPage(props: {
  person: Person;
  borrowed: BorrowedGear[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, borrowed, typed, problem } = props;
  return (
    <Page title="Borrowed gear" personId={person.id}>
      <InventoryLink />
      <h1>Borrowed gear</h1>
      <p>You have this gear and take care of it, but others own it.</p>
      {borrowed.length === 0 && <p>You have not borrowed anything</p>}
      <ul class="items">
        {borrowed.map((loan) => (
          <li>
            <a href={`/loans/${loan.id}`}>
              <GearSummary gear={loan} path={`/loans/${loan.id}`} loan={`Owner: ${loan.owner}`} />
            </a>
          </li>
        ))}
      </ul>
      <h2>Borrowed from someone without an account</h2>
      <p>Owners with an account record the loan themselves, and it then appears here.</p>
      <form method="post" action="/borrowed" autocomplete="off">
        <NewRecordFields owner={personalSpace(person)} />
        {problem && <p role="alert">{problem}</p>}
        <label>
          What you borrowed
          <input name="name" value={text(typed?.name)} required maxlength={longestText} />
        </label>
        <label>
          How many pieces
          <input name="count" value={text(typed?.count ?? "1")} type="number" min="1" max={highestCount} required />
        </label>
        <label>
          Owner
          <input name="lender" value={text(typed?.lender)} required maxlength={longestText} />
        </label>
        <button>Record it</button>
      </form>
    </Page>
  );
}

/** What the holder sees of a loan. */
export function LoanPage(props: { person: Person; loan: BorrowedGear; typed?: Record<string, unknown>; problem?: string }) {
  const { person, loan, typed, problem } = props;
  return (
    <Page title={loan.name} personId={person.id}>
      <InventoryLink>
        <a href="/borrowed">Borrowed gear</a>
      </InventoryLink>
      <h1>{loan.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {loan.photoKey && <img class="photo" src={`/loans/${loan.id}/photo`} alt={`Photo of ${loan.name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{loan.owner}</dd>
        <dt>Last recorded holder</dt>
        <dd>{person.name}</dd>
        <dt>Lent since</dt>
        <dd>
          <Day seconds={loan.lentAt} />
        </dd>
        <dt>Condition</dt>
        <dd>{loan.condition ? conditionNames[loan.condition] : "Unknown"}</dd>
        <PieceFacts gear={loan} />
      </dl>
      <form method="post" action={`/loans/${loan.id}/return`}>
        <ChangeFields seen={loan.lastChange} />
        <button>Record its return</button>
      </form>
      {!loan.isReturnOnly && (
        <>
          <h2>Give it to someone else</h2>
          <p>They become responsible for its care and return, and you no longer see it here.</p>
          <form method="post" action={`/loans/${loan.id}/handover`} autocomplete="off">
            <ChangeFields seen={typed ? typed.seen : loan.lastChange} />
            <RecipientFields typed={typed} />
            <button>Hand over</button>
          </form>
        </>
      )}
    </Page>
  );
}

/** Where the owner of the item records that someone takes some of it. */
export function LendPage(props: {
  person: Person;
  owner: Space;
  item: Item;
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, owner, item, typed, problem } = props;
  return (
    <Page title={`Lend ${item.name}`} personId={person.id}>
      <InventoryLink owner={owner}>
        <a href={`/items/${item.id}`}>{item.name}</a>
      </InventoryLink>
      <h1>Lend {item.name}</h1>
      <p>{owner.name} still owns it. Whoever takes it is responsible for its care and return, for as long as the loan lasts.</p>
      <form method="post" action={`/items/${item.id}/lend`} autocomplete="off">
        <input type="hidden" name="id" value={crypto.randomUUID()} />
        <SeenField seen={typed ? typed.seen : item.lastChange} />
        {problem && <p role="alert">{problem}</p>}
        <label>
          How many of the {onHand(item)} on hand
          <input name="pieces" value={text(typed?.pieces ?? "1")} type="number" min="1" max={onHand(item)} required />
        </label>
        <RecipientFields typed={typed} />
        <button>Lend</button>
      </form>
    </Page>
  );
}

/** Who takes gear. */
function RecipientFields({ typed }: { typed?: Record<string, unknown> }) {
  return (
    <>
      <label>
        Personal code of whoever takes it
        <input name="person" value={text(typed?.person)} placeholder="From their Associations and stashes page" />
      </label>
      <label>
        Or their name, if they have no account
        <input name="name" value={text(typed?.name)} maxlength={longestText} />
      </label>
    </>
  );
}

export function NewItemPage(props: { person: Person; owner: Space; typed?: TypedItem; problem?: string }) {
  const { person, owner, typed, problem } = props;
  return (
    <Page title="Add an item" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Add an item</h1>
      <ItemForm action="/items" owner={owner} typed={typed} problem={problem} button="Add item">
        <NewRecordFields owner={owner} />
      </ItemForm>
    </Page>
  );
}

/** Whose record the form makes, and an identifier that lets it be sent twice without making two. */
function NewRecordFields({ owner }: { owner: Space }) {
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
      <SeenField seen={seen} />
      <input type="hidden" name="change" value={crypto.randomUUID()} />
    </>
  );
}

function SeenField({ seen }: { seen: unknown }) {
  return <input type="hidden" name="seen" value={text(seen)} />;
}

/** `otherOwners` are those that the person can record as the right owner instead. */
export function ItemPage(props: {
  person: Person;
  owner: Space;
  otherOwners: Space[];
  item: Item;
  typed?: TypedItem;
  problem?: string;
}) {
  const { person, owner, otherOwners, item, problem } = props;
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
  const mostToSplit = Math.min(item.count - 1, onHand(item));
  return (
    <Page title={item.name} personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>{item.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {item.photoKey && <img class="photo" src={`/items/${item.id}/photo`} alt={`Photo of ${item.name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{owner.name}</dd>
        <dt>Last recorded holder</dt>
        <dd>{holderOf(item) ?? "Unknown"}</dd>
        <dt>Location</dt>
        <dd>
          {item.location ?? "Unknown"}
          {item.location && onHand(item) === 0 && ", when it is not lent"}
        </dd>
        <dt>Condition</dt>
        <dd>{item.condition ? conditionNames[item.condition] : "Unknown"}</dd>
        <dt>Availability</dt>
        <dd>
          {availability(item)}
          {availability(item) === "Available" && item.loans.length > 0 && `, ${onHand(item)} of ${item.count}`}
        </dd>
        <dt>Last checked</dt>
        <dd>{item.lastCheckedAt ? <Day seconds={item.lastCheckedAt} /> : "No sighting confirmed"}</dd>
        <PieceFacts gear={item} loan={item.loans.length > 0 && `, ${onHand(item)} on hand and ${lentCount(item)} lent`} />
      </dl>
      {item.loans.length > 0 && (
        <>
          <h2>Lent</h2>
          <ul class="items">
            {item.loans.map(({ id, count, holder, lentAt, lastChange }) => (
              <li>
                {holder}
                <small>
                  {count} of {item.count} since <Day seconds={lentAt} />
                </small>
                {canManage(owner) && (
                  <form method="post" action={`/items/${item.id}/loans/${id}/return`}>
                    <ChangeFields seen={lastChange} />
                    <button class="quiet">Record return from {holder}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {canManage(owner) && onHand(item) > 0 && (
        <a class="button" href={`/items/${item.id}/lend`}>
          Lend
        </a>
      )}
      <form method="post" action={`/items/${item.id}/sighting`}>
        <SeenField seen={item.lastChange} />
        <button class="quiet">I have just seen it and its details are right</button>
      </form>
      {canManage(owner) && mostToSplit > 0 && (
        <>
          <h2>Split off pieces</h2>
          <form method="post" action={`/items/${item.id}/split`} autocomplete="off">
            <input type="hidden" name="id" value={crypto.randomUUID()} />
            <SeenField seen={item.lastChange} />
            <label>
              How many to split off
              <input name="pieces" value="1" type="number" min="1" max={mostToSplit} required />
            </label>
            <DifferenceFields typed={item} />
            <button>Split off</button>
          </form>
        </>
      )}
      {canManage(owner) ? (
        <>
          <h2>Edit item</h2>
          <ItemForm action={`/items/${item.id}`} owner={owner} item={item} typed={typed} button="Save changes">
            <ChangeFields seen={typed.seen} />
          </ItemForm>
        </>
      ) : (
        <form method="post" action={`/items/${item.id}/condition`} autocomplete="off">
          <ChangeFields seen={item.lastChange} />
          <ConditionField label={item.count > 1 ? `Condition of all ${item.count} pieces` : "Condition"} chosen={item.condition} />
          <button>Save condition</button>
        </form>
      )}
      {otherOwners.length > 0 && (
        <>
          <h2>Wrong owner</h2>
          <p>The item leaves the inventory and the kits of {owner.name}. Everything else about it stays.</p>
          <form method="post" action={`/items/${item.id}/owner`} autocomplete="off">
            <ChangeFields seen={item.lastChange} />
            <label>
              Right owner
              <select name="owner">
                {otherOwners.map(({ id, name }) => (
                  <option value={id}>{name}</option>
                ))}
              </select>
            </label>
            <button>Correct the owner</button>
          </form>
        </>
      )}
    </Page>
  );
}

function PieceFacts({ gear, loan }: { gear: Gear; loan?: string | false }) {
  const { count, weightGrams, distinction } = gear;
  return (
    <>
      {distinction && (
        <>
          <dt>Sets it apart</dt>
          <dd>{distinction}</dd>
        </>
      )}
      <dt>Count</dt>
      <dd>
        {count}
        {loan}
      </dd>
      <dt>Weight</dt>
      <dd>
        {count > 1 && weightGrams !== null && `${weightGrams} g each, `}
        {weight(gear)}
        {count > 1 && weightGrams !== null && " together"}
      </dd>
    </>
  );
}

export function KitsPage(props: { person: Person; owner: Space; kits: Pick<Kit, "id" | "name">[] }) {
  const { person, owner, kits } = props;
  return (
    <Page title="Kits" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Kits</h1>
      {kits.length === 0 && <p>No kits yet</p>}
      <ul class="items">
        {kits.map(({ id, name }) => (
          <li>
            <a href={`/kits/${id}`}>{name}</a>
          </li>
        ))}
      </ul>
      {canManage(owner) && (
        <a class="button" href={`${pathOf(owner)}/kits/new`}>
          Make a kit
        </a>
      )}
    </Page>
  );
}

export function NewKitPage(props: {
  person: Person;
  owner: Space;
  items: Item[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, owner, items, typed = {}, problem } = props;
  return (
    <Page title="Make a kit" personId={person.id}>
      <KitsLink owner={owner} />
      <h1>Make a kit</h1>
      <KitForm action="/kits" name={typed.name} chosen={chosenItems(typed)} items={items} problem={problem} button="Make kit">
        <NewRecordFields owner={owner} />
      </KitForm>
    </Page>
  );
}

/** `items` is the owner's whole inventory, from which the form chooses. */
export function KitPage(props: {
  person: Person;
  owner: Space;
  kit: Kit;
  items: Item[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, owner, kit, items, typed, problem } = props;
  const packed = items.filter(({ id }) => kit.itemIds.includes(id));
  return (
    <Page title={kit.name} personId={person.id}>
      <KitsLink owner={owner} />
      <h1>{kit.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {packed.length === 0 ? <p>Nothing in this kit yet</p> : <p>{weights(packed)}</p>}
      <ItemList items={packed} />
      {canManage(owner) && (
        <>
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
        </>
      )}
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

export function NotesPage(props: {
  person: Person;
  owner: Space;
  notes: LenderNote[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, owner, notes, typed, problem } = props;
  return (
    <Page title="Lender notes" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Lender notes</h1>
      <p>
        Remember whom to ask for gear. Nobody has promised it.{" "}
        {owner.kind === "personal" ? "Only you can read these notes." : `Everyone with access to ${owner.name} can read these notes.`}
      </p>
      {notes.length === 0 && <p>No notes yet</p>}
      <ul class="items">
        {notes.map(({ id, lender, gear }) => {
          const note = (
            <span class="name">
              {lender}
              <small>{gear}</small>
            </span>
          );
          return <li>{canManage(owner) ? <a href={`/notes/${id}`}>{note}</a> : note}</li>;
        })}
      </ul>
      {canManage(owner) && (
        <>
          <h2>Add a note</h2>
          <NoteForm action="/notes" typed={typed} problem={problem} button="Add note">
            <NewRecordFields owner={owner} />
          </NoteForm>
        </>
      )}
    </Page>
  );
}

export function NotePage(props: {
  person: Person;
  owner: Space;
  note: LenderNote;
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, owner, note, problem } = props;
  const typed = props.typed ?? { ...note, seen: note.lastChange };
  return (
    <Page title="Change a note" personId={person.id}>
      <InventoryLink owner={owner}>
        <a href={`${pathOf(owner)}/notes`}>Lender notes</a>
      </InventoryLink>
      <h1>Change a note</h1>
      <NoteForm action={`/notes/${note.id}`} typed={typed} problem={problem} button="Save changes">
        <ChangeFields seen={typed.seen} />
      </NoteForm>
    </Page>
  );
}

function NoteForm(props: {
  action: string;
  typed?: Record<string, unknown>;
  problem?: string;
  button: string;
  children?: Child;
}) {
  const { action, typed, problem, button, children } = props;
  return (
    <form method="post" action={action} autocomplete="off">
      {children}
      {problem && <p role="alert">{problem}</p>}
      <label>
        Whom to ask
        <input name="lender" value={text(typed?.lender)} required maxlength={longestText} />
      </label>
      <label>
        What they may lend
        <input name="gear" value={text(typed?.gear)} required maxlength={longestText} />
      </label>
      <button>{button}</button>
    </form>
  );
}

function KitsLink({ owner }: { owner: Space }) {
  return (
    <InventoryLink owner={owner}>
      <a href={`${pathOf(owner)}/kits`}>Kits</a>
    </InventoryLink>
  );
}

function SpacesLink() {
  return (
    <InventoryLink>
      <a href="/spaces">Associations and stashes</a>
    </InventoryLink>
  );
}

/** Leads to the person's own inventory, and to the association or stash that the page is about. */
function InventoryLink({ owner, children }: { owner?: Space; children?: Child }) {
  return (
    <nav>
      <a href="/">Inventory</a>
      {owner && owner.kind !== "personal" && <a href={pathOf(owner)}>{owner.name}</a>}
      {children}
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

function ItemForm(props: {
  action: string;
  owner: Space;
  /** The item to edit. Leave it out for a new one. */
  item?: Item;
  typed?: TypedItem;
  problem?: string;
  button: string;
  children?: Child;
}) {
  const { action, owner, item, typed, problem, button, children } = props;
  const isLent = item !== undefined && item.loans.length > 0;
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
      {owner.kind === "personal" && (
        <label>
          {isLent ? "Who has the pieces that are not lent" : "Who has it"}
          <select name="holder">
            <option value="">Unknown</option>
            <option value="owner" selected={typed?.holder === "owner"}>
              I have it
            </option>
          </select>
        </label>
      )}
      <label>
        {isLent ? "Where it is when it is not lent" : "Where it is"}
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
      <ConditionField label="Condition" chosen={typed?.condition} />
    </>
  );
}

function ConditionField({ label, chosen }: { label: string; chosen: unknown }) {
  return (
    <label>
      {label}
      <select name="condition">
        <option value="">Unknown</option>
        {conditions.map((condition) => (
          <option value={condition} selected={chosen === condition}>
            {conditionNames[condition]}
          </option>
        ))}
      </select>
    </label>
  );
}

const conditionNames: Record<Condition, string> = { good: "Good", worn: "Worn", broken: "Broken", spoiled: "Spoiled" };

/** What pages show of pieces that belong together, whether the person owns or borrows them. */
type Gear = Pick<Item, "name" | "count" | "weightGrams" | "distinction" | "condition" | "photoKey">;

/** What tells the gear apart from other gear with the same name. */
function setsApart({ count, distinction, condition }: Gear) {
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

function text(field: unknown) {
  return typeof field === "string" ? field : "";
}

/** The weight of all the pieces. */
function weight({ count, weightGrams }: Gear) {
  return weightGrams === null ? "Unknown weight" : `${count * weightGrams} g`;
}

function weights(items: Item[]) {
  const { knownGrams, missingWeights } = totalWeight(items);
  return `${knownGrams} g known, ${missingWeights} ${missingWeights === 1 ? "weight" : "weights"} missing`;
}
