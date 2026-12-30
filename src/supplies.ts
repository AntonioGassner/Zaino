import type { StoredGear } from "./deposits";
import { piecesIn, usability } from "./inventory";

/** What someone needs from a stash. What is left out or empty sets no limit. */
export interface SupplyRequest {
  /** The name that owners gave the supplies. */
  kind: string;
  /** What has to set them apart, such as their valve. */
  distinction?: string;
  /** Whether they have to be full or partial. */
  fill?: string;
}

const isUsable = ({ condition }: StoredGear) => usability(condition) === "Available";

/** Owners can write the same text in different ways. Pages show any space between words as one. */
const plain = (text: string | null) => (text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** What can be used of each kind of supply in a stash. Kinds without anything usable are there too. */
export function supplyTotals(stored: StoredGear[]) {
  const kinds = Map.groupBy(stored.filter(({ fill }) => fill), ({ name }) => plain(name));
  return [...kinds.values()].map((batches) => {
    const usable = batches.filter(isUsable);
    return {
      kind: batches[0].name,
      full: piecesIn(usable.filter(({ fill }) => fill === "full")),
      partial: piecesIn(usable.filter(({ fill }) => fill === "partial")),
      knownGrams: usable.reduce((total, { count, amountGrams }) => total + count * (amountGrams ?? 0), 0),
      /** How many usable pieces have no amount, which `knownGrams` leaves out. */
      missingAmounts: piecesIn(usable.filter(({ amountGrams }) => amountGrams === null)),
      isEstimate: usable.some(({ amountBasis }) => amountBasis === "estimated"),
    };
  });
}

/** Everything that sets supplies in a stash apart, each once. */
export function supplyDistinctions(stored: StoredGear[]) {
  const distinctions = stored.flatMap(({ fill, distinction }) => (fill && distinction ? distinction : []));
  return [...Map.groupBy(distinctions, plain).values()].map(([first]) => first);
}

/** The oldest usable supplies in a stash that meet the request. Undefined when there are none. */
export function suggestSupply(stored: StoredGear[], { kind, distinction, fill }: SupplyRequest) {
  return stored
    .filter((gear) => gear.fill && isUsable(gear) && plain(gear.name) === plain(kind))
    .filter((gear) => (!distinction || plain(gear.distinction) === plain(distinction)) && (!fill || gear.fill === fill))
    .sort((one, other) => one.depositedOn.localeCompare(other.depositedOn))
    .at(0);
}
