import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Agent } from "./agents";
import { latestDay, noPermission, type DepositableGear, type DepositPermission, type StoredGear } from "./deposits";
import { columns, mostRows, type Choices, type Decision, type Detail, type Difference, type ListedRow, type OpenImport, type PlannedRow } from "./imports";
import {
  availability,
  conditions,
  heaviestGrams,
  highestCount,
  holderOf,
  lentCount,
  locationOf,
  longestText,
  noSupply,
  onHand,
  storedCount,
  totalWeight,
  usability,
  usableCount,
  withoutPhoto,
  type Condition,
  type Item,
  type Supply,
} from "./inventory";
import { chosenItems, type Kit } from "./kits";
import { groupByHolder, type BorrowedGear } from "./loans";
import type { LenderNote } from "./notes";
import type { OpenRequest } from "./requests";
import type { Person } from "./sessions";
import { suggestSupply, supplyDistinctions, supplyTotals, type SupplyRequest } from "./supplies";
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
        <a href={`${pathOf(owner)}/stored`}>Gear in stashes</a>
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
      {canManage(owner) && (
        <a class="button quiet" href={`${pathOf(owner)}/imports/new`}>
          Import a list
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
      <p>Give this code to an administrator who gives you access, or to someone who lends or hands you gear or lets you record its deposit. It does not open your inventory.</p>
      <p>
        <code>{person.id}</code>
      </p>
    </Page>
  );
}

/** `wanted` is what the person asked to have suggested, if they did. */
export function StashPage(props: { person: Person; stash: Space; stored: StoredGear[]; wanted?: SupplyRequest }) {
  const { person, stash, stored, wanted } = props;
  const totals = supplyTotals(stored);
  return (
    <Page title={stash.name} personId={person.id}>
      <SpacesLink />
      <h1>{stash.name}</h1>
      {stash.role === "administrator" && (
        <nav>
          <a href={`${pathOf(stash)}/access`}>Access</a>
        </nav>
      )}
      {stored.length === 0 && <p>Nothing is stored here</p>}
      {totals.length > 0 && (
        <>
          <h2>Usable supplies</h2>
          <dl>
            {totals.map((total) => (
              <>
                <dt>{total.kind}</dt>
                <dd>{usableAmount(total)}</dd>
              </>
            ))}
          </dl>
          <SuggestionForm stash={stash} kinds={totals.map(({ kind }) => kind)} distinctions={supplyDistinctions(stored)} wanted={wanted} />
        </>
      )}
      {wanted && <Suggestion wanted={wanted} gear={suggestSupply(stored, wanted)} />}
      {totals.length > 0 && <h2>Everything here</h2>}
      <StoredList stored={stored} describe={({ owner }) => `Owner: ${owner}`} />
      <a class="button" href={`${pathOf(stash)}/deposits/new`}>
        Record a deposit
      </a>
    </Page>
  );
}

function usableAmount({ full, partial, knownGrams, missingAmounts, isEstimate }: ReturnType<typeof supplyTotals>[number]) {
  const pieces = [full > 0 && `${full} full`, partial > 0 && `${partial} partly used`].filter(Boolean).join(" and ");
  const missing = missingAmounts > 0 && `${missingAmounts} ${missingAmounts === 1 ? "amount" : "amounts"} missing`;
  return pieces ? [pieces, knownGrams > 0 && grams(knownGrams, isEstimate), missing].filter(Boolean).join(", ") : "None usable";
}

function SuggestionForm(props: { stash: Space; kinds: string[]; distinctions: string[]; wanted?: SupplyRequest }) {
  const { stash, kinds, distinctions, wanted } = props;
  return (
    <form action={pathOf(stash)}>
      <label>
        What you need
        <select name="kind">
          {kinds.map((kind) => (
            <option value={kind} selected={wanted?.kind === kind}>
              {kind}
            </option>
          ))}
        </select>
      </label>
      {distinctions.length > 0 && (
        <label>
          What has to set it apart
          <select name="distinction">
            <option value="">Nothing in particular</option>
            {distinctions.map((distinction) => (
              <option value={distinction} selected={wanted?.distinction === distinction}>
                {distinction}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Full or partly used
        <select name="fill">
          <option value="">Either</option>
          <FillOptions chosen={wanted?.fill} />
        </select>
      </label>
      <button class="quiet">Suggest the oldest</button>
    </form>
  );
}

function Suggestion({ wanted, gear }: { wanted: SupplyRequest; gear?: StoredGear }) {
  return (
    <section role="status">
      {gear ? (
        <>
          <h2>Use the oldest first</h2>
          <StoredList stored={[gear]} describe={({ owner }) => `Owner: ${owner}`} />
        </>
      ) : (
        <p>No usable {wanted.kind} here meets this request</p>
      )}
    </section>
  );
}

/** The gear of an inventory that is in stashes, whether or not the person can open them. */
export function StoredPage({ person, owner, stored }: { person: Person; owner: Space; stored: StoredGear[] }) {
  return (
    <Page title="Gear in stashes" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Gear in stashes</h1>
      {stored.length === 0 && <p>Nothing is in a stash</p>}
      <StoredList stored={stored} describe={({ stash }) => `At ${stash}`} />
    </Page>
  );
}

function StoredList({ stored, describe }: { stored: StoredGear[]; describe: (gear: StoredGear) => string }) {
  return (
    <ul class="items">
      {stored.map((gear) => (
        <li>
          <a href={`/deposits/${gear.id}`}>
            <GearSummary gear={gear} path={`/deposits/${gear.id}`} loan={`${describe(gear)} · ${usability(gear.condition)}`} />
          </a>
          <small>
            Deposited <CalendarDay day={gear.depositedOn} />
          </small>
          <small>
            Last checked: <LastChecked seconds={gear.lastCheckedAt} />
          </small>
        </li>
      ))}
    </ul>
  );
}

export function StoredGearPage({ person, gear, problem }: { person: Person; gear: StoredGear; problem?: string }) {
  const { id, name, count, stash, lastChange } = gear;
  return (
    <Page title={name} personId={person.id}>
      <InventoryLink>{gear.isInStash > 0 && <a href={`/spaces/${gear.stashId}`}>{stash}</a>}</InventoryLink>
      <h1>{name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {gear.photoKey && <img class="photo" src={`/deposits/${id}/photo`} alt={`Photo of ${name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{gear.owner}</dd>
        <dt>Left by</dt>
        <dd>{gear.depositor}</dd>
        <dt>Recorded by</dt>
        <dd>{gear.recorder}</dd>
        <dt>Deposited</dt>
        <dd>
          <CalendarDay day={gear.depositedOn} />
        </dd>
        <dt>Last checked</dt>
        <dd>
          <LastChecked seconds={gear.lastCheckedAt} />
        </dd>
        <dt>Location</dt>
        <dd>{stash}</dd>
        <dt>Last recorded holder</dt>
        <dd>{gear.lastHolder ?? "Unknown"}</dd>
        <dt>Responsible now</dt>
        <dd>Nobody while it is stored</dd>
        <dt>Condition</dt>
        <dd>{gear.condition ? conditionNames[gear.condition] : "Unknown"}</dd>
        <dt>Availability</dt>
        <dd>{usability(gear.condition)}</dd>
        <PieceFacts gear={gear} />
      </dl>
      {gear.canTake > 0 && (
        <form method="post" action={`/deposits/${id}/withdraw`} autocomplete="off">
          <input type="hidden" name="id" value={crypto.randomUUID()} />
          <SeenField seen={lastChange} />
          <label>
            How many of the {count} you take
            <input name="pieces" value="1" type="number" min="1" max={count} required />
          </label>
          <button>I have taken it</button>
        </form>
      )}
      {gear.isInStash > 0 && !gear.canTake && <p>{noPermission(gear)}</p>}
      {gear.isInStash > 0 && (
        <>
          <form method="post" action={`/deposits/${id}/sighting`}>
            <SeenField seen={lastChange} />
            <button class="quiet">I have just seen it and its details are right</button>
          </form>
          <form method="post" action={`/deposits/${id}/condition`} autocomplete="off">
            <ChangeFields seen={lastChange} />
            <ConditionField label={count > 1 ? `Condition of all ${count} pieces` : "Condition"} chosen={gear.condition} />
            <button>Save condition</button>
          </form>
          {gear.fill && (
            <form method="post" action={`/deposits/${id}/amount`} autocomplete="off">
              <ChangeFields seen={lastChange} />
              <label>
                How many of the {count} this is about
                <input name="pieces" value="1" type="number" min="1" max={count} required />
              </label>
              <label>
                Full or partly used
                <select name="fill">
                  <FillOptions chosen={gear.fill} />
                </select>
              </label>
              <AmountFields typed={typedSupply(gear)} />
              <button>Save what is left</button>
            </form>
          )}
        </>
      )}
    </Page>
  );
}

/** Where someone with a role in the stash chooses the gear that was left there. */
export function DepositablePage({ person, stash, gear }: { person: Person; stash: Space; gear: DepositableGear[] }) {
  return (
    <Page title="Record a deposit" personId={person.id}>
      <InventoryLink owner={stash} />
      <h1>Record a deposit</h1>
      <p>
        Choose what was left at {stash.name}. For gear that is not here, whoever has it or manages it in its inventory first has to
        let you record it. They need your personal code from Associations and stashes.
      </p>
      {gear.length === 0 && <p>There is no gear that you can deposit</p>}
      <ul class="items">
        {gear.map((choice) => {
          const path = `${pathOf(stash)}/deposits/new/${choice.id}`;
          const from = choice.giver ? `Allowed by ${choice.giver}` : choice.loanId && `Lent to ${choice.depositor}`;
          return (
            <li>
              <a href={path}>
                <GearSummary gear={choice} path={path} loan={[`Owner: ${choice.owner}`, from].filter(Boolean).join(" · ")} />
              </a>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

export function DepositPage(props: {
  person: Person;
  stash: Space;
  gear: DepositableGear;
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, stash, gear, typed, problem } = props;
  const path = `${pathOf(stash)}/deposits/new`;
  return (
    <Page title={`Deposit ${gear.name}`} personId={person.id}>
      <InventoryLink owner={stash}>
        <a href={path}>Record a deposit</a>
      </InventoryLink>
      <h1>
        {gear.name} at {stash.name}
      </h1>
      {gear.photoKey && <img class="photo" src={`${path}/${gear.id}/photo`} alt={`Photo of ${gear.name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{gear.owner}</dd>
        <dt>Left by</dt>
        <dd>{gear.depositor}</dd>
        <PieceFacts gear={gear} />
      </dl>
      <p>
        {gear.loanId && `This ends the loan to ${gear.depositor}. `}
        Nobody becomes responsible for it by leaving it or by recording this. Everyone with a role in the stash can then see it
        {gear.fill ? ", but needs a permission to take it." : " and take it."}
      </p>
      <form method="post" action={`${path}/${gear.id}`} autocomplete="off">
        <input type="hidden" name="id" value={crypto.randomUUID()} />
        <SeenField seen={typed ? typed.seen : gear.lastChange} />
        {problem && <p role="alert">{problem}</p>}
        <DepositPiecesField gear={gear} typed={typed} />
        <label>
          Day on which it was left
          <input
            name="day"
            type="date"
            value={typed ? text(typed.day) : new Date().toISOString().slice(0, 10)}
            max={latestDay()}
            required
          />
          {!typed && <script src="/today.js" />}
        </label>
        <button>Record the deposit</button>
      </form>
    </Page>
  );
}

/** Lent gear is deposited as a whole, because a loan ends as a whole. */
function DepositPiecesField({ gear, typed }: { gear: DepositableGear; typed?: Record<string, unknown> }) {
  const { count, loanId } = gear;
  return (
    <label>
      How many pieces of {count}
      <input
        name="pieces"
        value={text(typed?.pieces ?? count.toString())}
        type="number"
        min={loanId ? count : 1}
        max={count}
        readonly={loanId !== null}
        required
      />
    </label>
  );
}

/** Where someone lets others record the deposit of gear that they have or manage. */
export function PermissionPage(props: {
  person: Person;
  gear: DepositableGear;
  permissions: DepositPermission[];
  typed?: Record<string, unknown>;
  problem?: string;
}) {
  const { person, gear, permissions, typed, problem } = props;
  const path = `/gear/${gear.id}/permission`;
  return (
    <Page title={`Deposit of ${gear.name}`} personId={person.id}>
      <InventoryLink />
      <h1>Let someone record a deposit of {gear.name}</h1>
      <p>
        They can record once that {gear.depositorId === person.id ? "you" : gear.depositor} left it in a stash where they have a role. Until
        then they see this gear and its owner, and nothing else.
      </p>
      <ul class="items">
        {permissions.map(({ id, recorder, count }) => (
          <li>
            {recorder}
            <small>
              {count} {count === 1 ? "piece" : "pieces"}
            </small>
            <form method="post" action={`${path}/${id}/end`}>
              <button class="quiet">Take back from {recorder}</button>
            </form>
          </li>
        ))}
      </ul>
      <form method="post" action={path} autocomplete="off">
        <input type="hidden" name="id" value={crypto.randomUUID()} />
        {problem && <p role="alert">{problem}</p>}
        <label>
          Personal code of whoever records it
          <input name="person" value={text(typed?.person)} required placeholder="From their Associations and stashes page" />
        </label>
        <DepositPiecesField gear={gear} typed={typed} />
        <button>Allow it</button>
      </form>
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
  if (request.kind === "import") return <ImportSummary {...request} agent={agent} />;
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

/** What the import would do, with everything that the agent chose. `id` is that of the request. */
function ImportSummary({ agent, id, plan, decisions }: { agent: Child; id: string; plan: OpenImport; decisions: Decision[] }) {
  const added = decisions.filter(({ item }) => item === null).length;
  const leftOut = decisions.filter(({ item }) => item === undefined).length;
  const choices = decisions.flatMap(({ row, item, replaced }) => {
    const resolved = row.group === "uncertain" && item !== undefined ? [item ? itemChoice(item) : "Add it as a new item"] : [];
    return [...resolved, ...replaced.map(replacement)].map((choice) => `Row ${row.listed.row}, ${row.listed.name}: ${choice}`);
  });
  return (
    <>
      {agent} asks to import a list into <b>{inventoryName(plan.space)}</b>
      <small>
        {added} new {added === 1 ? "item" : "items"} · {decisions.length - added - leftOut} already here · {leftOut} left out as uncertain
      </small>
      {choices.map((choice) => (
        <small>{choice}</small>
      ))}
      <a href={`/agents/requests/${id}`}>See the whole list</a>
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
  return <GearSummary gear={item} path={`/items/${item.id}`} loan={[lentTo(item), storedAt(item)].filter(Boolean).join(" · ")} />;
}

/** `path` is the gear's page, and `loan` says who else has or owns it, and where. */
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

/** Undefined when none of the item is in a stash. */
function storedAt(item: Item) {
  if (item.stored.length === 0) return undefined;
  const stashes = [...new Set(item.stored.map(({ stash }) => stash))].join(", ");
  return item.count === 1 ? `At ${stashes}` : `${storedCount(item)} at ${stashes}`;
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
      {!loan.lostSpace && (
        <>
          {loan.ownerId && <a href={`/gear/${loan.id}/permission`}>Let someone record that you left it in a stash</a>}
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

export function NewImportPage({ person, owner, problem }: { person: Person; owner: Space; problem?: string }) {
  return (
    <Page title="Import a list" personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>Import a list</h1>
      <p>Choose a CSV file with up to {mostRows} items for {inventoryName(owner)}. You see what it would do before anything is saved, and the file stays as it is.</p>
      <p>
        The first row names the columns, which can be <code>{Object.values(columns).join(", ")}</code>. Only{" "}
        <code>{columns.name}</code> is required. The weight is that of one piece, and the condition is {conditions.join(", ")} or empty.
        What is empty stays unknown.
      </p>
      <form method="post" action="/imports" enctype="multipart/form-data">
        <NewRecordFields owner={owner} />
        {problem && <p role="alert">{problem} Nothing was imported.</p>}
        <label>
          List as a CSV file
          <input name="list" type="file" accept=".csv,text/csv" required />
        </label>
        <button>Preview</button>
      </form>
    </Page>
  );
}

const inventoryName = (owner: Space) => (owner.kind === "personal" ? "your own inventory" : owner.name);

/** `choices` are those made so far. They say nothing about another version of the preview. */
export function ImportPage(props: { person: Person; plan: OpenImport; choices?: Choices; problem?: string }) {
  const { person, plan, choices, problem } = props;
  const { id, space, rows, leftOut, version } = plan;
  const { resolve, replace } = choices?.version === version ? choices : { resolve: [], replace: [] };
  const inGroup = <Group extends PlannedRow["group"]>(group: Group) =>
    rows.filter((row): row is PlannedRow & { group: Group } => row.group === group);
  const [added, matching, uncertain] = [inGroup("new"), inGroup("matching"), inGroup("uncertain")];
  return (
    <Page title="Import a list" personId={person.id}>
      <InventoryLink owner={space} />
      <h1>Import into {inventoryName(space)}</h1>
      {problem && <p role="alert">{problem}</p>}
      <p>Nothing is saved yet. Check what the import would do.</p>
      {leftOut.length > 0 && <p>Not imported: {leftOut.join(", ")}</p>}
      <form method="post" action={`/imports/${id}`} autocomplete="off">
        <input type="hidden" name="version" value={version} />
        <ImportGroup name="New" rows={added} about="These become new items.">
          {() => undefined}
        </ImportGroup>
        <ImportGroup name="Matching" rows={matching} about="These are here already and keep what Zaino knows, unless you choose to replace it.">
          {({ listed, item, differences }) => (
            <>
              <a href={`/items/${item.id}`}>
                <ItemSummary item={item} />
              </a>
              {differences.map((difference) => (
                <label class="check">
                  <input
                    type="checkbox"
                    name="replace[]"
                    value={`${listed.row} ${difference.detail}`}
                    checked={replace.some(({ row, detail }) => row === listed.row && detail === difference.detail)}
                  />
                  {replacement(difference)}
                </label>
              ))}
            </>
          )}
        </ImportGroup>
        <ImportGroup name="Uncertain" rows={uncertain} about="Zaino cannot tell what these are. It leaves them out until you decide.">
          {({ listed, reason, candidates }) => {
            const chosen = resolve.find(({ row }) => row === listed.row)?.item;
            return (
              <>
                <p>{reason}</p>
                {candidates.map((item) => (
                  <a href={`/items/${item.id}`}>
                    <ItemSummary item={item} />
                  </a>
                ))}
                {/* A list to choose from would cut off long choices on a phone, where the end can be what tells them apart. */}
                <fieldset>
                  <legend>What to do with row {listed.row}</legend>
                  <ResolveChoice row={listed.row} value="" isChosen={chosen === undefined}>
                    Leave it out for now
                  </ResolveChoice>
                  {candidates.map((item) => (
                    <ResolveChoice row={listed.row} value={item.id} isChosen={item.id === chosen}>
                      {itemChoice(item)}
                    </ResolveChoice>
                  ))}
                  <ResolveChoice row={listed.row} value="new" isChosen={chosen === null}>
                    Add it as a new item
                  </ResolveChoice>
                </fieldset>
              </>
            );
          }}
        </ImportGroup>
        <button>Import</button>
      </form>
      <form method="post" action={`/imports/${id}/cancel`}>
        <button class="quiet">Cancel</button>
      </form>
    </Page>
  );
}

/** One answer to what an uncertain row is, as `readChoices` reads it. */
function ResolveChoice({ row, value, isChosen, children }: { row: number; value: string; isChosen: boolean; children: Child }) {
  return (
    <label class="check">
      <input type="radio" name={`resolve-${row}`} value={value} checked={isChosen} />
      <span>{children}</span>
    </label>
  );
}

/** `children` shows what Zaino has for a row. */
function ImportGroup<Row extends PlannedRow>(props: { name: string; rows: Row[]; about: string; children: (row: Row) => Child }) {
  const { name, rows, about, children } = props;
  const title = `${name} (${rows.length})`;
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {rows.length > 0 && <p>{about}</p>}
      <ul class="items">
        {rows.map((row) => (
          <li>
            Row {row.listed.row}: <b>{row.listed.name}</b>
            <small>{listedFacts(row.listed)}</small>
            {children(row)}
          </li>
        ))}
      </ul>
    </section>
  );
}

const listedFacts = ({ count, ...facts }: ListedRow) => factsOf({ ...facts, ...noSupply, count: count ?? 1, photoKey: null });

const factsOf = (gear: Gear & Pick<Item, "location">) => [setsApart(gear), gear.location, weight(gear)].filter(Boolean).join(" · ");

/** Tells an item apart from others with the same name where no photo can. */
const itemChoice = (item: Item) => `It is ${item.name}, ${factsOf(item)}`;

const detailNames: Record<Detail, string> = {
  name: "name",
  count: "count",
  weightGrams: "weight",
  distinction: "description of what sets it apart",
  condition: "condition",
  location: "location",
};

function replacement({ detail, live, listed }: Difference) {
  const show = (value: Difference["live"]) => {
    if (value === null) return "Unknown";
    if (detail === "condition") return conditionNames[value as Condition]; // The only values of this detail.
    return detail === "weightGrams" ? `${value} g` : value;
  };
  return `Replace the ${detailNames[detail]} ${show(live)} with ${show(listed)}`;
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
    ...typedSupply(item),
    holder: isPartlyHeld(item) ? "kept" : item.holder && "owner",
    location: item.location,
    seen: item.lastChange,
  };
  const mostToSplit = Math.min(item.count - 1, onHand(item));
  return (
    <Page title={item.name} personId={person.id}>
      <InventoryLink owner={owner} />
      <h1>{item.name}</h1>
      {problem && <p role="alert">{problem}</p>}
      {problem && props.typed && <a href="#edit">Correct it under Edit item</a>}
      {item.photoKey && <img class="photo" src={`/items/${item.id}/photo`} alt={`Photo of ${item.name}`} />}
      <dl>
        <dt>Owner</dt>
        <dd>{owner.name}</dd>
        <dt>Last recorded holder</dt>
        <dd>{holderOf(item) ?? "Unknown"}</dd>
        <dt>Location</dt>
        <dd>
          {locationOf(item) ?? "Unknown"}
          {item.location && lentCount(item) === item.count && ", when it is not lent"}
        </dd>
        <dt>Condition</dt>
        <dd>{item.condition ? conditionNames[item.condition] : "Unknown"}</dd>
        <dt>Availability</dt>
        <dd>
          {availability(owner, item)}
          {availability(owner, item) === "Available" &&
            usableCount(owner, item) < item.count &&
            `, ${usableCount(owner, item)} of ${item.count}`}
        </dd>
        <dt>Last checked</dt>
        <dd>
          <LastChecked seconds={item.lastCheckedAt} />
        </dd>
        <PieceFacts gear={item} parts={partsOf(item)} />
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
                {canManage(owner) && <a href={`/gear/${id}/permission`}>Let someone record that {holder} left it in a stash</a>}
              </li>
            ))}
          </ul>
        </>
      )}
      {item.stored.length > 0 && (
        <>
          <h2>In a stash</h2>
          <p>Nobody is responsible for these pieces until someone takes them.</p>
          <ul class="items">
            {item.stored.map(({ id, stash, count }) => (
              <li>
                <a href={`/deposits/${id}`}>
                  {count} of {item.count} at {stash}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {item.withdrawals.length > 0 && (
        <>
          <h2>Taken from a stash</h2>
          <ul class="items">
            {item.withdrawals.map(({ stash, count, taker, takenAt, depositor, recorder, depositedOn }) => (
              <li>
                {taker} took {count} from {stash} on <Day seconds={takenAt} />
                <small>
                  Left by {depositor} on <CalendarDay day={depositedOn} />, recorded by {recorder}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
      {canManage(owner) && onHand(item) > 0 && (
        <>
          <a class="button" href={`/items/${item.id}/lend`}>
            Lend
          </a>
          <a href={`/gear/${item.id}/permission`}>Let someone record that you left it in a stash</a>
        </>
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
            <DifferenceFields typed={{ ...item, ...typedSupply(item) }} />
            <button>Split off</button>
          </form>
        </>
      )}
      {canManage(owner) ? (
        <>
          <h2 id="edit">Edit item</h2>
          <ItemForm
            action={`/items/${item.id}`}
            owner={owner}
            item={item}
            typed={typed}
            problem={props.typed && problem}
            button="Save changes"
          >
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

/** Whether the owner has some of the pieces on hand and the holder of the others is unknown. */
const isPartlyHeld = (item: Item) => item.heldCount > 0 && item.heldCount < onHand(item);

/** How many of the item's pieces are on hand, lent and in a stash. Undefined when all are on hand. */
function partsOf(item: Item) {
  const [lent, stored] = [lentCount(item), storedCount(item)];
  if (lent + stored === 0) return undefined;
  const kept = isPartlyHeld(item) && ` (${item.heldCount} with ${item.holder}, ${onHand(item) - item.heldCount} unknown)`;
  const parts = [`${onHand(item)} on hand${kept || ""}`, lent > 0 && `${lent} lent`, stored > 0 && `${stored} stored`];
  return `, ${new Intl.ListFormat("en-GB").format(parts.filter((part) => part !== false))}`;
}

/** The supply form's fields for what is recorded about the gear. */
function typedSupply({ fill, amountGrams, amountBasis }: Supply) {
  return { fill, amount: amountGrams?.toString(), estimated: amountBasis === "estimated" && "on" };
}

/** `parts` says where the pieces are. */
function PieceFacts({ gear, parts }: { gear: Gear; parts?: string }) {
  const { count, weightGrams, distinction } = gear;
  return (
    <>
      {distinction && (
        <>
          <dt>Sets it apart</dt>
          <dd>{distinction}</dd>
        </>
      )}
      {gear.fill && (
        <>
          <dt>Amount left</dt>
          <dd>{amountLeft(gear)}</dd>
        </>
      )}
      <dt>Count</dt>
      <dd>
        {count}
        {parts}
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
  fill?: unknown;
  amount?: unknown;
  estimated?: unknown;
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
  const isAway = item !== undefined && onHand(item) < item.count;
  const isNoneOnHand = item !== undefined && onHand(item) === 0;
  return (
    // Browsers would otherwise suggest what one person typed to the next person on the same phone.
    <form
      method="post"
      action={action}
      enctype="multipart/form-data"
      autocomplete="off"
      aria-describedby={problem && "item-problem"}
    >
      {children}
      {/* The page of an item announces the problem at its top already. */}
      {problem && (
        <p id="item-problem" class="problem" role={item ? undefined : "alert"}>
          {problem}
        </p>
      )}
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
      {owner.kind === "personal" && isNoneOnHand && <input type="hidden" name="holder" value="kept" />}
      {owner.kind === "personal" && !isNoneOnHand && (
        <label>
          {isAway ? "Who has the pieces that are neither lent nor stored" : "Who has it"}
          <select name="holder">
            {item && isPartlyHeld(item) && (
              <option value="kept" selected={typed?.holder === "kept"}>
                I have {item.heldCount}, the others are unknown
              </option>
            )}
            <option value="" selected={typed?.holder === ""}>
              Unknown
            </option>
            <option value="owner" selected={typed?.holder === "owner"}>
              {item && isPartlyHeld(item) ? "I have all of them" : "I have it"}
            </option>
          </select>
        </label>
      )}
      <label>
        {isAway ? "Where it is when it is neither lent nor stored" : "Where it is"}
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
      <label>
        Supply that gets used up
        <select name="fill">
          <option value="">No, other gear</option>
          <FillOptions chosen={typed?.fill} />
        </select>
      </label>
      <AmountFields typed={typed} />
    </>
  );
}

function FillOptions({ chosen }: { chosen: unknown }) {
  return (
    <>
      {Object.entries(fillNames).map(([fill, name]) => (
        <option value={fill} selected={chosen === fill}>
          {name}
        </option>
      ))}
    </>
  );
}

function AmountFields({ typed }: { typed?: Pick<TypedItem, "amount" | "estimated"> }) {
  return (
    <>
      <label>
        Grams left in one piece
        <input
          name="amount"
          value={text(typed?.amount)}
          type="number"
          min="1"
          max={heaviestGrams}
          placeholder="Only for supplies, empty if unknown"
        />
      </label>
      <label class="check">
        <input type="checkbox" name="estimated" checked={typed?.estimated === "on"} />
        This amount is an estimate
      </label>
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
const fillNames: Record<NonNullable<Supply["fill"]>, string> = { full: "Full", partial: "Partly used" };

/** What pages show of pieces that belong together, whether the person owns or borrows them. */
type Gear = Pick<Item, "name" | "count" | "weightGrams" | "distinction" | "condition" | "photoKey"> & Supply;

/** What tells the gear apart from other gear with the same name. */
function setsApart(gear: Gear) {
  const { count, distinction, condition } = gear;
  const facts = [count > 1 && `${count} pieces`, distinction, condition && conditionNames[condition], amountLeft(gear)];
  return facts.filter(Boolean).join(" · ");
}

/** Whether a supply is full, and what is left in its pieces. Undefined for other gear. */
function amountLeft({ count, fill, amountGrams, amountBasis }: Gear) {
  if (!fill) return undefined;
  if (amountGrams === null) return `${fillNames[fill]}, unknown amount`;
  const isEstimate = amountBasis === "estimated";
  const amounts = [`${grams(amountGrams, isEstimate)}${count > 1 ? " each" : ""}`, count > 1 && `${grams(count * amountGrams, isEstimate)} together`];
  return [fillNames[fill], ...amounts].filter(Boolean).join(", ");
}

const grams = (amount: number, isEstimate: boolean) => (isEstimate ? `about ${amount} g (estimate)` : `${amount} g`);

function Day({ seconds }: { seconds: number }) {
  const moment = new Date(seconds * 1000).toISOString();
  return (
    <>
      <time datetime={moment}>{moment.slice(0, 10)} UTC</time>
      <script src="/time.js" />
    </>
  );
}

/** `day` has no time of day, so it is the same day everywhere. */
function CalendarDay({ day }: { day: string }) {
  return <time datetime={day}>{new Date(day).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" })}</time>;
}

function LastChecked({ seconds }: { seconds: number | null }) {
  return seconds === null ? <>No sighting confirmed</> : <Day seconds={seconds} />;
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
