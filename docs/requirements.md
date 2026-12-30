# Zaino requirements

This is the working specification for the first two releases. It is meant to change after real use. The words used here are defined in the [glossary](../GLOSSARY.md).

- **Decided** rules are in the release sections.
- **Defaults to try** are practical guesses. Change them if they get in the way.
- **Open questions** have no agreed answer yet.

All people, groups, places and quantities in the examples are fictional.

## Purpose

The first group of about ten people should be able to

- know what they own, where it is and who has it
- share association gear and stashes
- reach the meeting point with everything the expedition needs
- account for what came home, stayed at camp, broke, was used up or still needs returning

Getting the gear there matters more than perfect records. Sack-by-sack detail is optional, and little will be recorded underground.

## Delivery

1. **Release 1: inventory.** Personal and association inventories, stashes, kits and loans.
2. **Release 2: expeditions.** Work starts as soon as Release 1 is built. It does not wait for a separate inventory trial or approval.
3. **One small field trial.** A small group uses both releases together on a real expedition.
4. **Revise.** Use what happened to fix, cut or change features and update this document.

### Outside the first two releases

- Automatic replenishment and stock targets
- Other automation
- Automatic reading of group chats
- Direct sync between nearby phones without a connection

### Working platform

The working choice is Cloudflare Workers, D1 and R2 Standard object storage. Expect a large first import, busy periods around trips and long quiet periods. The aim is to start within the free allowances, which is a target and not a guarantee. No paid service has been approved.

## Release 1: inventory

### Inventory and items

- Each person has one private inventory. It lists what they own even when an item is lent, in a stash or on an expedition.
- An association has its own inventory.
- Owner, holder, location, condition, availability and last checked date are separate facts.
- Identical items can share one count. Relevant differences split the count. Ropes are separated by length and condition, and by other differences that matter, such as elasticity.
- An unknown weight is shown as unknown, never as zero. Totals show the known weight and how many weights are missing.
- The mobile interface is built around photos.
- A kit contains actual items. Using an item in several kits does not create more items.

### Views

Each person can browse

- what they own
- what they have lent and who holds it
- other people's or an association's gear they hold, including long-term loans
- the association inventories and stashes they can access

An association can view its gear by holder. A borrowed item never appears as owned by the borrower.

### Loans

- The holder is responsible for care and return.
- When another person physically takes an item, they become its holder. The owner stays the same.
- A borrower or lender can be a person without an account.
- A lender note is private, or visible within an association if recorded there. Past willingness to lend never counts as a commitment.

### Stashes

- A stash lasts between expeditions and can contain items from several owners.
- Each deposit records who left what and when. Consumables keep their owner.
- An administrator can record a deposit for someone else without becoming its borrower.
- An owner can take back their own items.
- Show the deposit date and last checked date. No extra confirmation is needed before relying on the contents.
- Keep separate batches and suggest the oldest usable supplies first.
- Record full and partly used supplies separately. A remaining amount can be an estimate and must be marked as one.
- Spoiled supplies stay visible but do not count as usable.

### Import, backup and agents

- Personal and association inventories can be imported in bulk, then enriched with photos and details.
- Importing must not overwrite live data. This applies to the source records and to details already added in Zaino.
- Data can be backed up to a PC and restored.
- Google sign-in is the preferred way to sign in.
- An agent connected through MCP can read and write as the signed-in user, with no more access than that user.

## Release 2: expeditions

### Create and copy

- An expedition has a name, dates, participants, a meeting point map link and a short plan. Only invited people can access it.
- An expedition starts with one master by default. Several masters can serve as equals. They can add participants without accounts and record confirmations on anyone's behalf.
- A new expedition can copy earlier needs and earlier shared items as suggestions.
- Copying clears every commitment, lock and sack assignment.
- Every suggested item whose owner is not in the new group is flagged, including association gear.
- When a lender is outside the group, flag the need for fresh confirmation. Copy only details the new group may see. A private lender note stays with its author.

### Needs, offers and errands

- A personal or shared need specifies a function, quantity and any essential attributes, such as battery compatibility. A participant can confirm a suggested equivalent or choose another item.
- A participant can use a kit, adjust it for this trip, or check a broad group such as "sleeping kit ready" without listing everything.
- Tasks that are not gear can sit beside needs.
- Put all outstanding gaps at the top, including unfilled needs, items awaiting pickup and purchases. Show who promised to handle an errand even before they have the item.
- Several offers can compete for one need. Masters choose which offers become shared contributions. The others stay as backups.
- An actual item counts once, even if it appears in several kits or views. Intentional spares are shown as extra.

### Prepare and depart

| Stage | Meaning | Counts towards |
|---|---|---|
| Need | Something is required | Nothing yet |
| Offered | Someone could provide it | Possible options |
| Chosen | A master selected the offer | The plan |
| In pile | A participant has it and will bring it | Gathered gear |
| Locked | It is physically packed and will reach the meeting point | Ready for the meeting point |
| Final packing | Loose gear is in a sack | Ready to walk |

- Participants lock items individually. They can lock most of their gear while an errand remains open.
- A participant can confirm a pile together. A new item cannot inherit an earlier check. Moving a planned assignment alone never transfers physical custody.
- A box loaded in a car can be ready for the meeting point and still need final packing before the walk. Show what remains to go into sacks at the parking lot.
- Shared gear can be redistributed at the car park. Recording the exact sack is optional.
- Weight not assigned to a person is shown separately.
- Missing items are shown clearly but do not block departure.
- At departure, Zaino keeps a snapshot of the plan.

### Dropouts

- Removing a participant removes their personal needs.
- Shared needs their gear was covering reopen. Other participants' piles and locks do not change.
- If the person physically has shared or borrowed gear, they remain its holder.
- A late lock from a removed participant cannot restore readiness. Keep it as evidence of where the gear may be and ask who can bring it now.

### Return and archive

- Participants can confirm normal returns in bulk and deal separately with missing, broken, used, stashed or swapped items. Record condition independently of location. A broken drill can still be at camp.
- Someone who unpacks another person's item can tap **"Ce l'ho io"**. They become the holder and the owner can see it. Handovers in between do not need to be recorded.
- An explicit report about an item takes priority over a bulk return.
- After everyone has reported, the group sees the items nobody has accounted for.
- After a week for corrections, the expedition is archived for reference. Unresolved loans stay open.

### Offline use

- Participants can open a previously downloaded expedition offline, including its relevant stash, piles and sacks.
- Offline changes include late needs and items, assigning piles and sacks, locking individual items, deposits, withdrawals, condition, consumption and returns.
- Phones exchange changes when they reconnect, not directly with each other.
- Compatible changes merge. Conflicts appear in one view with who reported what and when.
- Apply current access rights to each conflict and its history when devices reconnect. A hidden kit's contents must stay hidden even if someone else changed them while offline.
- People resolve conflicts manually. The person who actually has the item can resolve its holder. Nothing is overwritten silently.

### Visibility, sharing and publishing

- Everyone in an expedition sees the shared floor, gaps, kit checks and expandable personal trip gear by default.
- A participant can make their personal kit private.
- Joining an expedition does not reveal a person's wider inventory or give ongoing access to an association or stash.
- A live share shows a personal loadout to chosen people as it changes. It grants no access to the rest of the expedition, anyone else's loadout or any stash.
- Publishing is a separate, deliberate action. It creates a fixed list of functional needs that others can copy and fill with their own gear.
- A published loadout contains no other members, locations or private fields. Borrowed personal gear becomes a generic need, such as "sleeping bag".

### Agents

- MCP can read and update expeditions as the signed-in user.
- A user can ask an agent to extract promises from a chat and record them for participants. This does not create a chat integration.
- A promise in a chat never marks an item as packed.

## Roles and actions

There are two ongoing roles, administrator and contributor. Expedition roles are separate and end with the expedition.

| Person | Can do | Does not gain |
|---|---|---|
| Inventory owner | Manage their items, photos, kits, loans and sharing | Access to other inventories |
| Association or stash administrator | Manage its access and records, including deposits for others | Ownership or responsibility as holder |
| Association or stash contributor | Browse it and help update it, with limits listed under defaults | Administration |
| Expedition master | Manage all expedition actions, choose offers and confirm for participants | Access to private inventories or ongoing stash access |
| Participant | Manage their own needs, pile, locks and returns, offer gear and see the shared plan | Ongoing association or stash access |
| Participant without an account | Be assigned gear and confirmed by a master | Sign-in access |
| Agent | Act for its user within that user's access | Extra permissions |

## Defaults to try

| Topic | Starting default |
|---|---|
| Contributor actions | Can add deposits, withdrawals, checks and condition changes. Administrators also manage access, imports and corrections to ownership. |
| Import | Preview new, matching and uncertain items. Repeating an import does not duplicate matches or replace existing details without review. |
| Private personal kit | Others see only whether that person is ready. Shared items they bring stay visible. |
| Stash items on a trip | Participants without stash access see only the items relevant to that expedition. |
| Lost access | A holder can still see and return the item they have, but cannot browse the rest. |
| Departure | A master marks the expedition as departed, which creates the snapshot. |
| Archive date | Seven days after the expedition's end date. Late corrections to loans remain possible. |
| Bulk return | Applies to the items the person was bringing, except those with an explicit report or conflict. |
| Same item in two sacks | Keep meeting-point readiness only if a current participant's packing confirmation still applies and only the final sack is disputed. Otherwise flag the item for verification. |

### Defaults for offline conflicts

Reports made without seeing each other need review if they cannot both be true or may describe the same event. A later handover made after seeing the earlier record is a normal change. The same upload sent twice counts once. See [resolving offline changes](offline-reconciliation.md) for the proposed screen and a three-phone trial.

| Offline reports | Proposed result |
|---|---|
| The stash has 5 canisters. Ada takes 2 and Bo takes 1. | Both merge. 2 remain. |
| The stash has 5 canisters. Ada takes 3 and Bo takes 3. | Keep both reports. Show 6 taken from 5 and ask them to correct the extra 1. |
| Ada and Bo each report that 2 of 6 meals were eaten. | Ask whether they mean the same meal. The answer is 4 or 2 left. |
| The stash had 5 canisters. Ada counts 4. Bo separately takes 1. | Ask whether Ada counted before or after Bo took it. The answer is 3 or 4. |
| Ada adds a photo. Bo marks the same rope as worn. | Both merge. |
| Ada confirms a drill in the red sack while Bo moves its assignment to the blue sack. | Count one drill. Never mark the blue sack checked on Ada's evidence. Verify which sack holds it. |
| Ada and Bo both say "Ce l'ho io" for one lamp. | Show both reports. The person with the lamp confirms. |
| Ada confirms all her gear returned. Bo has reported that he holds her lamp. | Bo stays the holder. The rest of Ada's return closes. |

## Acceptance scenarios

### Release 1

**I1. Import safely**
- Given an association list with 12 different items, 2 without weights
- When it is imported, a photo is added in Zaino and the unchanged list is imported again
- Then there are still 12 items, the photo remains and 2 weights are shown as unknown

**I2. Lend part of a count**
- Given Ada owns 6 identical carabiners
- When she lends 2 to Bo
- Then Ada still owns 6, with 2 shown as lent to Bo
- And Bo sees 2 borrowed carabiners, with no change to what he owns

**I3. Keep relevant differences**
- Given two 60 m ropes in good condition and one 40 m rope
- When one 60 m rope is marked worn
- Then Zaino shows three separate entries with one rope each

**I4. See association gear by person**
- Given Dia has a sack owned by Example Club on long-term loan
- When the club views gear by holder
- Then the sack appears under Dia
- And Dia sees it as borrowed, not owned

**I5. Use a mixed-owner stash**
- Given Ada has 2 older and 1 newer full canisters in Example Stash, each with 230 g of gas
- And Bo has 1 partly used canister there with about 100 g left
- And there is a packet of spoiled tea
- When Cy looks for a full canister
- Then Zaino suggests one from Ada's older batch
- And after Cy takes it, Cy is its holder and Ada is still its owner
- And the stash shows 2 full canisters and 1 partial one, with about 560 g of gas in total
- And the tea is visible but not counted as usable

**I6. Record a deposit for someone else**
- Given Dia administers Example Stash and Example Club owns a rope held by Bo
- When Dia records that Bo left the rope there
- Then the club remains the owner, Bo is the depositor and Dia is the recorder
- And Dia is not shown as its borrower

**I7. Reuse items in kits**
- Given Ada owns 1 stove and adds it to two kits
- When she views her inventory
- Then she still owns 1 stove and its weight counts once

**I8. Keep access private**
- Given Bo cannot access Ada's inventory
- When Bo or his agent asks to read it
- Then access is refused
- And Ada's private lender notes are not shown

**I9. Restore a backup**
- Given a PC backup with items, photos, loans, stashes and access roles
- When it is restored into an empty test copy
- Then the item counts, photos, owners, holders and roles match the backup

### Release 2

**E1. Reuse an earlier expedition**
- Given an earlier shared list with Ada's stove, Bo's pot, Cy's rope and Example Club's drill
- When it is copied for Ada, Bo and Eli
- Then all four items are suggestions with no commitments, locks or sacks
- And Cy's rope and the club's drill are flagged because their owners are not in the group

**E2. Choose between offers**
- Given a need for 2 stoves and offers from Ada, Bo, Cy and Dia
- When a master chooses Ada's and Bo's
- Then Cy's and Dia's stoves are backups
- And when only Ada has put her stove in her pile, 1 of 2 is gathered

**E3. Prepare with something still to buy**
- Given Ada needs 10 items, including 2 bottles of water she will buy on the way
- When she locks the other 8
- Then those 8 remain locked
- And the water errand is at the top, with 8 of 10 ready

**E4. Travel with a loose box**
- Given a drill in a box loaded in Bo's car
- When Bo locks it without choosing a sack
- Then it is ready for the meeting point and still needs final packing
- And the group can depart without recording which sack it went into

**E5. Show honest weights**
- Given Ada's pile has her 100 g lamp, Bo's 300 g pot and a broad "sleeping kit ready" check
- And a 3,000 g drill has not been assigned to anyone
- When the group views weights
- Then Ada shows 400 g known plus 1 unknown weight
- And the group shows 3,400 g known, including 3,000 g unassigned

**E6. Handle a dropout**
- Given Cy has the club's only drill and locks it while offline
- When a master removes Cy and Cy's phone later sends the lock
- Then Cy's personal needs disappear and the drill need shows 0 of 1
- And other people's locks do not change
- And Cy is still the holder of the club's drill

**E7. Return by exception**
- Given 20 shared items left with the group
- And 18 return normally, Bo unpacks Dia's lamp and nobody finds one rope
- When Bo taps "Ce l'ho io" and everyone completes their return
- Then 18 items are closed, Bo holds Dia's lamp and 1 rope is unaccounted for
- And archiving the expedition does not close Bo's loan or remove the missing rope from its owner's inventory

**E8. Reconnect several phones**
- Given Ada and Bo start each [offline example](#defaults-for-offline-conflicts) independently from the same plan and relevant inventory
- When they record the two changes offline and reconnect in either order
- Then each result matches the table and both original reports remain visible in any conflict

**E9. Respect expedition visibility**
- Given Eli joins an expedition that uses one rope from Example Stash
- When Eli views the plan
- Then Eli sees the rope and the group's trip gear
- And Eli cannot browse the stash or anyone's inventory
- And if Ada makes her personal kit private, Eli can no longer expand it
- And if two earlier edits to that kit conflict when phones reconnect, neither the conflict card nor its history reveals the hidden details to Eli

**E10. Publish a clean loadout**
- Given Ada's loadout includes her lamp and a sleeping bag borrowed from Dia
- When Ada publishes it
- Then the copy lists "lamp" and "sleeping bag" as needs
- And it does not mention Dia, any location or private notes
- And later changes to Ada's loadout do not change the published copy

**E11. Include someone without an account**
- Given Fay has no account and has promised in a chat to bring a rope
- When a master asks an agent to record that promise
- Then the promise is recorded under Fay's name
- And the rope is not locked until packing is confirmed by a person

## Field trial

Use both releases with a small group from preparation through archive. Include all of the following.

- one association item and one stash
- one participant without an account
- two phones changing the plan offline
- one late errand
- one swapped or missing item on return

### Questions after the trial

1. Did all the critical gear reach the meeting point?
2. Which gaps did Zaino reveal, and which did it miss?
3. Which steps did people skip or find annoying?
4. Could the group find who had every item after a week?
5. What should be fixed, removed or tried differently?

## Open questions

None of these needs a perfect answer before building. Use the simplest safe behaviour and revisit it after the trial.

**Gear and responsibility**
- Can an expedition reserve an item, and what happens if two want it on the same dates?
- Does an owner or association need to confirm that an item was returned?
- Who decides if two people disagree and neither clearly has the item?
- Can someone name a new holder who has not confirmed it?
- When may people use someone else's consumables, and must they replace or repay them?
- Who is responsible for looking after items while they are in a stash?

**Administration and privacy**
- Who appoints or replaces administrators, and what happens if the only one leaves?
- Who can make or restore a full backup without gaining access to private inventories?
- How are backups protected, and how long are they kept?
- What can remain on an offline phone after its user loses access?

**Agents and migration**
- Which agent changes need the user's confirmation, especially bulk edits, access changes and publishing?
- When does Zaino replace each existing inventory as the place to make changes?
