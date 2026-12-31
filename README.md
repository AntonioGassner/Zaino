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

What each role can do is a [default to try](docs/requirements.md#defaults-to-try). Contributors see an association's items, photos, kits and lender notes, confirm sightings and change conditions. In a stash they also record deposits and withdrawals. For [supplies](#keep-supplies-in-a-stash), two provisional rules differ from that table. Nobody takes those of others without a permission, and everyone with a role in the stash can record what is left of them. Only administrators change anything else.

### Import a list

Open your own inventory, or that of an association you administer, and press **Import a list**. Choose a CSV file, which any spreadsheet can save. Zaino only reads it, so your list stays as it is.

```csv
name,count,weight_grams,distinction,condition,location
Example carabiner,6,50,,good,Example shed
Example rope,1,,"60 m, dynamic",good,Example shed
```

- The first row names the columns. Only `name` is required, the order does not matter, and the preview lists the columns that Zaino does not import.
- `count` is the number of identical pieces, or 1 if it is empty. `weight_grams` is the weight of one piece in whole grams. `condition` is `good`, `worn`, `broken` or `spoiled`. What is empty stays unknown.
- Commas or semicolons separate the columns. The file has to be in UTF-8 and can have up to 2,000 items and 500,000 characters.
- A list with a mistake is refused as a whole, with the numbers of the rows to correct.

The preview saves nothing in the inventory. It shows three groups:

- **New** rows become items.
- **Matching** rows are here already, because they were imported before or because exactly one item has the same name and the same text about what sets it apart. Zaino keeps what it knows and shows where the list differs. Check a difference to replace that one detail.
- **Uncertain** rows may be gear that is already here, or are in the list more than once. They stay out until you say which item each one is, or that it is new.

Zaino remembers which item each row became. You can import the list again after you renamed an item, added a photo or corrected a detail, and get no duplicates. A row counts as another one when its `name` or `distinction` changes in the list. Rows that have both in common are told apart by their other columns, so one of them becomes uncertain when these change. Holders, supplies, photos and sightings are not part of a list, so add them in Zaino.

If the inventory changes before you press **Import**, so that the preview is no longer right, nothing is saved and you see a new one. An open preview is yours alone. It ends after a day, when you cancel it, or when you may no longer import there. All of this is a [default to try](docs/requirements.md#defaults-to-try).

### Lend and borrow gear

Open an item and press **Lend** to record who takes how many of its pieces. Name someone by their personal code, which they find under **Associations and stashes**, or by name if they have no account. The item stays in your inventory, and **Lent gear** lists what is away by who has it. An association's administrators lend its gear in the same way.

Zaino can know that you have some of the pieces on hand without knowing who has the others, for example after you took one back from a stash. Editing other details keeps that, and **I have all of them** claims the rest. While none of the pieces is on hand, there is nothing to choose. Lending, storing or splitting takes the pieces that you are known to have first, and a returned loan gives them back. If you had all the other pieces on hand, or none were there, a return shows you with all of them. This order is provisional. A lower count drops the pieces with an unknown holder first.

Your own gear on hand counts as available when its condition, holder and location are known. An association's gear needs no holder for that, only a condition and a location.

**Borrowed gear** lists what you have and others own. There you record that you returned it or handed it over, and gear that you borrowed from someone without an account. Nobody has to confirm any of this. If the loan has changed since you opened the page, Zaino saves nothing and keeps the recorded holder.

Borrowing opens nothing else of the owner's. Someone who loses access to an association can still see and return its gear that they have, but not hand it over. This and accepting records without a confirmation are provisional.

### Keep gear in a stash

A stash holds gear of several owners. Open it under **Associations and stashes** and press **Record a deposit** to choose the gear, how many pieces and the day. You can choose

- what is on hand in your own inventory or in that of an association you can access
- what you borrowed, or what is lent from an inventory that you manage
- what someone else lets you record

For the last one, whoever has the gear or manages it in its inventory opens it, presses **Let someone record that you left it in a stash** and enters your personal code. That covers one deposit of that gear and shows you nothing else of its owner's. They can take it back until you use it, and it ends for good when too few pieces are left on hand, the gear changes hands or its owner is corrected, or they lose the access that let them give it. An agent cannot give this permission.

A deposit keeps the owner, who left the gear, who recorded it and the day apart. It ends the loan of whoever left borrowed gear and makes nobody responsible while the gear is stored. Everyone with a role in the stash can check the gear, change its condition and take it with **I have taken it**, which makes them its holder. [Supplies](#keep-supplies-in-a-stash) of others need a permission too. If only some of an owner's identical pieces are stored and their condition changes, they become an item of their own.

Owners find their gear under **Gear in stashes** and can take it back without a role in the stash, but see nothing else there. Its item page keeps who took it. Someone who loses access to a stash can still see and return what they took. All of this is provisional, and gear borrowed from someone without an account cannot be deposited yet.

### Keep supplies in a stash

Gas, tea and anything else that gets used up is a supply. Set **Supply that gets used up** on the item page to **Full** or **Partly used**, and give the grams left in one piece if you know them. Check **This amount is an estimate** for a guess. Zaino then marks the amount and every total that contains it.

Each deposit of supplies is a batch with its own owner, day and condition. The stash page shows what can be used of each kind, which are the supplies with the same name. It suggests the oldest batch that is usable, and full or partly used if you ask for that. Supplies that are spoiled, broken or of unknown condition stay in the list and count for neither. If you see that some of a supply is gone, open it and press **Save what is left**.

A role in the stash is not enough to take the supplies of others, not even for its administrators. Until it is decided when people may use them, only someone at this computer can allow it for one person and one deposit:

`npm run supply:permit -- <deposit> <code>`

The deposit is the last part of the address of its page, and the code is the personal code of whoever may take it. Add `--end` before the deposit to end the permission. It also ends when that person loses access to the stash or the owner is corrected. Pieces that become an item of their own, because their condition or amount changed, need a new one. Owners take back their own supplies without a permission.

### Connect an agent

An agent is an MCP client on your computer that reads and changes the same records as you, with the same limits.

1. Open **Agents** from your inventory, name the agent and press **Connect**. Zaino shows its address, such as `http://localhost:8787/mcp`, and its key once.
2. Give both to a client that supports Streamable HTTP. It sends the key in the header `Authorization: Bearer <key>`.

The key works for 30 days, or until you press **Disconnect**. Whoever has it can act as you, so keep it out of shared files. It opens no page of the app.

An agent can only ask to import a list, to give or revoke access and to correct an owner. You confirm or refuse each request under **Agents**. A confirmation counts once, for the change that is shown, and only if you may still make it. For an import that is the one list, its inventory and every choice that the agent made about it. **See the whole list** opens its preview with these choices, where you can also change them and import it yourself. A request ends without an answer when the item, that person's access or what the import would do changes first, or when you may no longer make the change. Which changes need one is provisional.

Photos from agents must be JPEG images of at most 1280 pixels with nothing but the picture, because no browser removes the place where they were taken.

### Save a PC backup and restore it

A PC backup is one encrypted file with the records, photos and access of everyone. Only someone at the computer that runs Zaino can save or restore one, with the commands below. No page of the app and no agent can do it, whatever someone's role is.

1. Make the two keys once with `npm run backup:keys -- ../zaino-save.key ../zaino-unlock.key`. Keep the unlock key somewhere else, such as on a USB stick in a drawer, and never beside the backups. Without it no backup can be opened, and nobody can replace it.
2. Save a backup with `npm run backup:save -- ../zaino-save.key ../zaino-2026-03-05.backup`. The app can keep running. The command never replaces a file. If it is interrupted, it leaves a file that ends in `.partial`, which is not a backup. Delete that file before you save again under the same name.
3. Try each backup in an empty copy, which leaves your own records alone:

```sh
npm run db:init -- --persist-to ../zaino-copy
npm run backup:restore -- --persist-to ../zaino-copy ../zaino-unlock.key ../zaino-2026-03-05.backup
npm run dev -- --persist-to ../zaino-copy --port 8789
```

Open <http://localhost:8789> and sign in as before. The copy needs the same identity provider, but nothing else of the original. Delete its directory when you are done, because it holds everything unencrypted.

After losing the original, leave out `--persist-to` and restore into the empty database of a new checkout, before anyone signs in there. A backup only fits the version of Zaino that saved it. For an older one, check that version out, restore, then update Zaino and run `npm run db:init` again.

**What comes back.** Everything as it was when the backup was saved, including who can open what. Someone whose access was revoked after that has it again, so revoke it again before you let people in. Sign-ins, agents with their keys and requests, and open import previews are not in a backup. Everyone signs in again and connects their agents again.

**What can go wrong.** A damaged or incomplete backup, one with other tables or columns than Zaino restores, the wrong key, or a copy that already has records restores nothing. Zaino does not save a backup from a database whose tables were changed by hand so that no copy would take it. If a restore is interrupted by a power cut, delete that copy and start again with an empty one.

**Whom you have to trust.**

| Who has | Can do | Cannot do |
|---|---|---|
| the backup file | nothing with it | read or change it unnoticed |
| the save key, at the computer that runs Zaino | save backups, and so decide what is in them | open or restore any backup |
| the unlock key and a backup | restore it, and so read all of it outside the app | open anyone's inventory by signing in to the app |

Neither key signs anyone in or widens what they see there. The encryption protects the file and not the computer. Whoever can read `.wrangler/state` there, or in a restored copy, can read all records and photos without a key. Give the unlock key only to someone whom everyone trusts with that.

Who may hold these keys, this way of protecting the file, and how long backups are kept are provisional and still [open questions](docs/requirements.md#open-questions). Zaino deletes no backup by itself.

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
