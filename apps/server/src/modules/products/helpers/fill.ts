import { MAX_FILL_STEPS } from "../constants";

export interface ChoiceDraw {
  bundleVariantId: string;
  left: number | null;
  low: boolean | null;
  perUnit: number | null;
  quantity: number;
  slotId: string;
  source: string | null;
  stockId: string | null;
}

export interface ChoiceFill {
  low: boolean;
  sellable: boolean;
}

type Uses = Map<string, number>;

interface Source {
  low: boolean;
  uses: Uses;
}

interface Slot {
  quantity: number;
  sources: Map<string, Source>;
}

interface Pack {
  left: Map<string, number>;
  slots: Map<string, Slot>;
}

function packsOf(draws: ChoiceDraw[]) {
  const packs = new Map<string, Pack>();
  for (const draw of draws) {
    const pack = packs.get(draw.bundleVariantId) ?? {
      left: new Map(),
      slots: new Map(),
    };
    packs.set(draw.bundleVariantId, pack);
    const slot = pack.slots.get(draw.slotId) ?? {
      quantity: draw.quantity,
      sources: new Map(),
    };
    pack.slots.set(draw.slotId, slot);
    if (draw.source === null) {
      continue;
    }
    const source = slot.sources.get(draw.source) ?? {
      low: false,
      uses: new Map(),
    };
    slot.sources.set(draw.source, source);
    source.low ||= draw.low === true;
    if (draw.stockId !== null) {
      source.uses.set(draw.stockId, draw.perUnit ?? 1);
      pack.left.set(draw.stockId, draw.left ?? 0);
    }
  }
  return packs;
}

function tightStocks({ left, slots }: Pack) {
  const demand = new Map<string, number>();
  for (const { quantity, sources } of slots.values()) {
    for (const { uses } of sources.values()) {
      for (const [stockId, perUnit] of uses) {
        demand.set(stockId, (demand.get(stockId) ?? 0) + quantity * perUnit);
      }
    }
  }
  return new Set(
    [...left].flatMap(([stockId, units]) =>
      units < (demand.get(stockId) ?? 0) ? [stockId] : [],
    ),
  );
}

const covers = (lighter: Uses, heavier: Uses) =>
  [...lighter].every(
    ([stockId, perUnit]) => perUnit <= (heavier.get(stockId) ?? 0),
  );

const usesKey = (uses: Uses) =>
  [...uses]
    .map(([stockId, perUnit]) => `${stockId}:${perUnit}`)
    .toSorted()
    .join(",");

const unitsOf = (uses: Uses) =>
  [...uses.values()].reduce((sum, perUnit) => sum + perUnit, 0);

function useful(candidates: Uses[], left: Map<string, number>) {
  const usable = [
    ...new Map(
      candidates
        .filter((uses) =>
          [...uses].every(
            ([stockId, perUnit]) => perUnit <= (left.get(stockId) ?? 0),
          ),
        )
        .map((uses) => [usesKey(uses), uses]),
    ).values(),
  ];
  const kept = new Set<Uses>();
  let comparisons = 0;
  for (const uses of usable.toSorted((a, b) => unitsOf(a) - unitsOf(b))) {
    comparisons += kept.size;
    if (
      comparisons > MAX_FILL_STEPS ||
      ![...kept].some((other) => covers(other, uses))
    ) {
      kept.add(uses);
    }
  }
  return usable.filter((uses) => kept.has(uses));
}

const byKey = <T>(entries: Map<string, T>) =>
  [...entries].toSorted(([a], [b]) => a.localeCompare(b));

interface Open {
  quantity: number;
  sources: Uses[];
}

function openSlots(pack: Pack, comfortable: boolean) {
  const tight = tightStocks(pack);
  const open: Open[] = [];
  for (const [, { quantity, sources }] of byKey(pack.slots)) {
    const kept = byKey(sources).flatMap(([, { low, uses }]) =>
      comfortable && low
        ? []
        : [new Map([...uses].filter(([stockId]) => tight.has(stockId)))],
    );
    if (!kept.some((uses) => uses.size === 0)) {
      open.push({ quantity, sources: useful(kept, pack.left) });
    }
  }
  return open.toSorted((a, b) => a.sources.length - b.sources.length);
}

function floorOf(slots: Open[]) {
  const floors = slots.map(() => new Map<string, number>());
  const running = new Map<string, number>();
  for (let at = slots.length - 1; at >= 0; at -= 1) {
    const { quantity, sources } = slots[at] as Open;
    const fewest = sources.reduce<Uses>(
      (least, uses) => (uses.size < least.size ? uses : least),
      sources[0] ?? new Map(),
    );
    for (const [stockId, perUnit] of fewest) {
      let least = perUnit;
      for (const uses of sources) {
        least = Math.min(least, uses.get(stockId) ?? 0);
        if (least === 0) {
          break;
        }
      }
      if (least > 0) {
        running.set(stockId, (running.get(stockId) ?? 0) + quantity * least);
      }
    }
    floors[at] = new Map(running);
  }
  return floors;
}

function fits(slots: Open[], start: Map<string, number>) {
  if (slots.some(({ sources }) => sources.length === 0)) {
    return false;
  }
  const left = new Map(start);
  const floors = floorOf(slots);
  const within = (at: number) =>
    [...(floors[at] ?? [])].every(
      ([stockId, need]) => need <= (left.get(stockId) ?? 0),
    );
  let steps = 0;
  const take = (uses: Uses, units: number) => {
    for (const [stockId, perUnit] of uses) {
      left.set(stockId, (left.get(stockId) ?? 0) - units * perUnit);
    }
  };
  const place = (at: number, from: number, need: number): boolean | null => {
    if (need === 0) {
      return at + 1 === slots.length || enter(at + 1);
    }
    const uses = (slots[at] as Open).sources[from];
    steps += 1;
    if (!uses || steps > MAX_FILL_STEPS) {
      return uses ? null : false;
    }
    const most = Math.max(
      0,
      Math.min(
        need,
        ...[...uses].map(([stockId, perUnit]) =>
          Math.floor((left.get(stockId) ?? 0) / perUnit),
        ),
      ),
    );
    for (let units = most; units >= 0; units -= 1) {
      take(uses, units);
      const placed = place(at, from + 1, need - units);
      take(uses, -units);
      if (placed !== false) {
        return placed;
      }
    }
    return false;
  };
  const enter = (at: number): boolean | null =>
    within(at) && place(at, 0, (slots[at] as Open).quantity);
  return slots.length === 0 || enter(0);
}

export function fillChoices(draws: ChoiceDraw[]) {
  const fills = new Map<string, ChoiceFill>();
  for (const [bundleVariantId, pack] of packsOf(draws)) {
    fills.set(bundleVariantId, {
      sellable: fits(openSlots(pack, false), pack.left) !== false,
      low: fits(openSlots(pack, true), pack.left) === false,
    });
  }
  return fills;
}
