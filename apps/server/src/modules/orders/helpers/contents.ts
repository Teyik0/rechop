import type * as OrderModel from "../model";

interface Line {
  id: string;
  parentId: string | null;
  productName: string;
  quantity: number;
  stock: {
    fulfillmentId: string;
    inventoryId: string | null;
    quantity: number;
  }[];
  variantName: string | null;
  variantSku: string | null;
}

type Units = Map<string, number | null>;

const taken = (stock: Line["stock"]) =>
  stock.reduce((sum, { quantity }) => sum + quantity, 0);

function unitsPerParcel(stock: Line["stock"], ordered: number): Units {
  const perStock = [
    ...Map.groupBy(stock, ({ inventoryId }) => inventoryId).values(),
  ];
  const parcels = new Set(stock.map(({ fulfillmentId }) => fulfillmentId));
  const untold = new Set(
    stock
      .filter(({ inventoryId }) => !inventoryId)
      .map(({ fulfillmentId }) => fulfillmentId),
  );
  return new Map(
    [...parcels].map((parcel) => {
      const [units = 0, ...others] = perStock.map(
        (rows) =>
          taken(rows.filter((row) => row.fulfillmentId === parcel)) /
          (taken(rows) / ordered),
      );
      const whole =
        untold.size < 2 &&
        units >= 1 &&
        Number.isInteger(units) &&
        others.every((other) => other === units);
      return [parcel, whole ? units : null];
    }),
  );
}

function packsPerParcel(pack: Line, children: Line[]) {
  const ready = new Map(
    [...Map.groupBy(pack.stock, ({ fulfillmentId }) => fulfillmentId)].map(
      ([parcel, rows]) => [parcel, taken(rows)],
    ),
  );
  const assembled = pack.quantity - taken(pack.stock);
  const parts = children
    .filter(({ stock }) => stock.length)
    .map((child) => ({
      child,
      perPack: child.quantity / pack.quantity,
      units: unitsPerParcel(
        child.stock,
        (child.quantity * assembled) / pack.quantity,
      ),
    }));
  const parcels = new Set([
    ...ready.keys(),
    ...parts.flatMap(({ units }) => [...units.keys()]),
  ]);
  return [...parcels].flatMap((parcel) => {
    const [packs = 0, ...others] = parts.map(
      ({ perPack, units }) => (units.get(parcel) ?? 0) / perPack,
    );
    const whole =
      Number.isInteger(packs) && others.every((other) => other === packs);
    const quantity = (ready.get(parcel) ?? 0) + (whole ? packs : 0);
    return [
      ...(quantity ? [{ line: pack, parcel, quantity }] : []),
      ...(whole && packs
        ? []
        : parts.flatMap(({ child, units }) => {
            const held = units.get(parcel);
            return held === undefined
              ? []
              : [{ line: child, parcel, quantity: held }];
          })),
    ];
  });
}

export function contentsOf(lines: Line[]) {
  const children = Map.groupBy(lines, ({ parentId }) => parentId);
  const held = (children.get(null) ?? []).flatMap((line) => {
    const inPack = children.get(line.id);
    return inPack
      ? packsPerParcel(line, inPack)
      : [...unitsPerParcel(line.stock, line.quantity)].map(
          ([parcel, quantity]) => ({ line, parcel, quantity }),
        );
  });
  const perParcel = Map.groupBy(held, ({ parcel }) => parcel);
  return (parcel: string): OrderModel.parcelItem[] =>
    (perParcel.get(parcel) ?? []).map(({ line, quantity }) => ({
      orderItemId: line.id,
      productName: line.productName,
      variantName: line.variantName,
      variantSku: line.variantSku,
      quantity,
    }));
}
