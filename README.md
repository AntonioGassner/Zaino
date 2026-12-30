# Zaino

Zaino helps a group answer three questions before a trip. What do we need? Who has it? What still needs to reach the meeting point?

Start with the [requirements and field scenarios](docs/requirements.md). The [glossary](GLOSSARY.md) defines the terms used across the inventory and the expedition checklist.

## First field trial

Build the inventory first, then use it in a shared expedition. Test both together with a small group. Before departure, check whether everyone can tell what is still missing. On return, check whether the owners can find gear that came home in someone else's sack.

Use the [three-phone trial](docs/offline-reconciliation.md) to check what happens when people edit the plan without reception and reconnect in different orders.

The existing personal prototype remains separate from this repository.

## Run it on your computer

Zaino is a Cloudflare Worker with a D1 database and an R2 bucket for photos. Everything below runs locally and needs no Cloudflare or Google account. You need Node.js 24.2 or later, and Chrome or Edge. Other browsers may refuse the secure sign-in cookies on `http://localhost`.

1. Install the dependencies with `npm ci`.
2. Copy the example settings with `cp .dev.vars.example .dev.vars`. Git ignores the copy.
3. Create the local database with `npm run db:init`. Run it again after pulling new files in `migrations/`. The photo bucket needs no setup.
4. Start the disposable identity provider with `npm run provider` and leave it running.
5. In a second terminal, start the app with `npm run dev` and open <http://localhost:8787>.

**Sign in with Google** then leads to the disposable provider, where you choose the fictional Ada, Bo, Cy or Dia. The database and photos are kept in `.wrangler/state`, so inventories survive a restart. Delete that directory and repeat step 3 to start over.

### Add an association or a stash

Only someone at this computer can start an association or a stash, because it needs a first administrator. The app can keep running.

1. Everyone who should administer it signs in once and opens **Associations and stashes**, which shows their personal code.
2. Run `npm run space:add -- association "Example Club" <code>`, or `stash` instead of `association`. Several codes make several administrators. Running it twice makes two.

The administrators then open it in the app and use **Access** to add contributors or other administrators by their personal codes, and to revoke access. The code only names a person and opens nothing. The last administrator cannot be removed, until it is decided who may appoint a successor.

What each role can do is a [default to try](docs/requirements.md#defaults-to-try). Contributors see an association's items, photos, kits and lender notes, confirm sightings and change conditions. Only administrators change anything else.

### Lend and borrow gear

Open an item and press **Lend** to record who takes how many of its pieces. Name someone by their personal code, which they find under **Associations and stashes**, or by name if they have no account. The item stays in your inventory, and **Lent gear** lists what is away by who has it. An association's administrators lend its gear in the same way.

**Borrowed gear** lists what you have and others own. There you record that you returned it or handed it over, and gear that you borrowed from someone without an account. Nobody has to confirm any of this. If the loan has changed since you opened the page, Zaino saves nothing and keeps the recorded holder.

Borrowing opens nothing else of the owner's. Whoever holds an association's gear without access to the association can see and return it, but not hand it over. This and accepting records without a confirmation are provisional.

### Connect an agent

An agent is an MCP client on your computer that reads and changes the same records as you, with the same limits.

1. Open **Agents** from your inventory, name the agent and press **Connect**. Zaino shows its address, such as `http://localhost:8787/mcp`, and its key once.
2. Give both to a client that supports Streamable HTTP. It sends the key in the header `Authorization: Bearer <key>`.

The key works for 30 days, or until you press **Disconnect**. Whoever has it can act as you, so keep it out of shared files. It opens no page of the app.

An agent can only ask to give or revoke access and to correct an owner. You confirm or refuse each request under **Agents**. A confirmation counts once, for the change that is shown, and only if you may still make it. A request ends without an answer when the item or that person's access changes first, or when you may no longer make the change. Which changes need one is provisional.

Photos from agents must be JPEG images of at most 1280 pixels with nothing but the picture, because no browser removes the place where they were taken.

### Settings

`wrangler.jsonc` holds the `DB` database binding, the `PHOTOS` bucket binding and the defaults. `.dev.vars` overrides them on your computer. `wrangler.env` turns off Wrangler's own database explorer and request tracing, which would bypass sign-in. Wrangler also serves local bucket objects without sign-in to anyone who knows their key, and has no setting to stop that. Zaino therefore gives each photo a random key and never sends it to a browser.

| Setting | Default | Meaning |
|---|---|---|
| `OIDC_ISSUER` | `https://accounts.google.com` | The OpenID Connect provider that verifies who is signing in |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | none | Zaino's registration with that provider. The callback path is `/auth/callback`. |
| `FIXTURE_SIGN_IN` | `off` | `on` accepts a provider running on this computer, and only while the app runs there too |

### Tests

`npm test` runs everything and `npm run test:smoke` only checks that Ada can sign in and open her inventory. The tests start their own app, database and identity provider, so they need no settings and leave your local inventory alone. The first run downloads a test browser. On Linux, install its system libraries with `npx playwright install-deps chromium`.

`npm run typecheck` checks the types.
