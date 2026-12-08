import * as InventoryModel from "@spice-world/server/modules/inventories/model";
import * as ProductModel from "@spice-world/server/modules/products/model";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
import { Input } from "@spice-world/ui/components/input";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { Value } from "typebox/value";

import { unitsOf } from "../../../../lib/format";
import type { Product } from "./product-view";

type Attribute = Product["category"]["attributes"][number];
type Update = NonNullable<ProductModel.variantOperations["update"]>[number];

export const DIMENSIONS = InventoryModel.stockDimension.anyOf.map(
  (d) => d.const,
);

export const LAYOUTS = ["VARIANT", "SHARED", "ATTRIBUTE", "CUSTOM"] as const;
export type Layout = (typeof LAYOUTS)[number];

const stockRow = t.Object({
  key: t.String(),
  id: t.Optional(t.String()),
  owned: t.Boolean(),
  released: t.Optional(t.Boolean()),
  named: t.Optional(t.Boolean()),
  valueId: t.Optional(t.String()),
  productName: t.Optional(t.Nullable(t.String())),
  name: InventoryModel.stockName,
  dimension: InventoryModel.stockDimension,
  quantity: InventoryModel.stockAmount,
  lowStockAt: InventoryModel.stockAmount,
});
export type Stock = UnwrapSchema<typeof stockRow>;

const bundleItem = t.Object({
  variantId: t.String(),
  productId: t.String(),
  quantity: ProductModel.itemQuantity,
  productName: t.String(),
  label: t.String(),
  price: t.Number(),
  image: t.Nullable(t.String()),
  available: t.Nullable(t.Number()),
  stock: t.Array(
    t.Object({
      inventoryId: t.String(),
      quantityPerUnit: t.Number(),
      available: t.Number(),
    }),
  ),
});
export type BundleItem = UnwrapSchema<typeof bundleItem>;

export const stockDraft = t.Object({
  kind: ProductModel.productKind,
  layout: t.Union([
    t.Literal("VARIANT"),
    t.Literal("SHARED"),
    t.Literal("ATTRIBUTE"),
    t.Literal("CUSTOM"),
  ]),
  attributeId: t.Optional(t.String()),
  dimension: InventoryModel.stockDimension,
  stocks: t.Array(stockRow),
  variants: t.Array(
    t.Object({
      id: t.Optional(t.String()),
      key: t.Optional(t.String()),
      deleted: t.Boolean(),
      attributeValueIds: t.Array(t.String()),
      price: ProductModel.variantCreate.properties.price,
      links: t.Array(
        t.Object({
          stock: t.String(),
          quantityPerUnit: InventoryModel.quantityPerUnit,
        }),
      ),
      items: t.Array(bundleItem),
    }),
  ),
});
export type StockDraft = UnwrapSchema<typeof stockDraft>;
type Row = StockDraft["variants"][number];

const pickedValue = (attribute: Attribute, valueIds: string[]) =>
  attribute.values.find(({ id }) => valueIds.includes(id));

const stockPerValue = (draft: StockDraft, attribute: Attribute) => {
  const stocks = new Map<string, string>();
  const consistent = draft.variants.every(({ attributeValueIds, links }) => {
    const value = pickedValue(attribute, attributeValueIds);
    const key = links[0]?.stock;
    if (!(value && key)) {
      return false;
    }
    const known = stocks.get(value.id) ?? key;
    stocks.set(value.id, known);
    return known === key;
  });
  return consistent && new Set(stocks.values()).size === stocks.size
    ? stocks
    : undefined;
};

const layoutOf = (
  draft: StockDraft,
  attributes: Attribute[],
): Pick<StockDraft, "attributeId" | "layout"> & {
  values?: Map<string, string>;
} => {
  const owned = draft.stocks.filter((stock) => stock.owned);
  const links = draft.variants.map((row) => row.links);
  const simple =
    owned.length === draft.stocks.length &&
    links.every((stock) => stock.length === 1);
  if (!simple) {
    return { layout: "CUSTOM" };
  }
  const used = new Set(links.flat().map(({ stock }) => stock));
  if (
    used.size === links.length &&
    links.flat().every(({ quantityPerUnit }) => quantityPerUnit === 1) &&
    owned.every(({ dimension }) => dimension === "COUNT")
  ) {
    return { layout: "VARIANT" };
  }
  if (used.size === 1) {
    return { layout: "SHARED" };
  }
  if (new Set(owned.map(({ dimension }) => dimension)).size > 1) {
    return { layout: "CUSTOM" };
  }
  for (const attribute of attributes) {
    const values = stockPerValue(draft, attribute);
    if (values) {
      return { layout: "ATTRIBUTE", attributeId: attribute.id, values };
    }
  }
  return { layout: "CUSTOM" };
};

export const shaped = (
  draft: Omit<StockDraft, "kind" | "layout" | "dimension">,
  attributes: Attribute[],
): StockDraft => {
  const { values, ...shape } = layoutOf(
    { ...draft, kind: "STANDARD", layout: "CUSTOM", dimension: "COUNT" },
    attributes,
  );
  const valueIds = new Map(
    [...(values ?? [])].map(([valueId, key]) => [key, valueId]),
  );
  return {
    ...shape,
    kind: "STANDARD",
    dimension: draft.stocks.find(({ owned }) => owned)?.dimension ?? "COUNT",
    stocks: draft.stocks.map((stock) => ({
      ...stock,
      valueId: valueIds.get(stock.key),
    })),
    variants: draft.variants,
  };
};

export const stockDraftOf = (product?: Product): StockDraft => {
  if (!product) {
    return {
      kind: "STANDARD",
      layout: "VARIANT",
      dimension: "COUNT",
      stocks: [],
      variants: [],
    };
  }
  const variants = product.variants.map(
    ({ id, price, stock, items, attributeValues }) => ({
      id,
      deleted: false,
      attributeValueIds: attributeValues.map((value) => value.id),
      price,
      links: (stock ?? []).map(({ inventoryId, quantityPerUnit }) => ({
        stock: inventoryId,
        quantityPerUnit,
      })),
      items: (items ?? []).map((item) => ({
        variantId: item.variantId,
        productId: item.productId,
        quantity: item.quantity,
        productName: item.productName,
        label:
          item.attributeValues.map(({ value }) => value).join(" · ") ||
          item.sku ||
          "",
        price: item.price,
        image: item.image?.urlThumb ?? null,
        available: item.available,
        stock: item.stock,
      })),
    }),
  );
  const { attributes } = product.category;
  const generated = new Set([
    titled(product.name),
    ...attributes.flatMap(({ values: options }) =>
      options.map(({ value }) => titled(product.name, value)),
    ),
    ...variants.map((row) => titled(product.name, rowLabel(row, attributes))),
  ]);
  const draft = shaped(
    {
      stocks: product.inventories.map(({ id, productId, ...stock }) => ({
        ...stock,
        id,
        key: id,
        owned: productId === product.id,
        named: !(productId === product.id && generated.has(stock.name)),
      })),
      variants,
    },
    attributes,
  );
  return product.kind === "BUNDLE"
    ? { ...draft, kind: "BUNDLE", layout: "CUSTOM", attributeId: undefined }
    : draft;
};

export const linkedStock = (picked: InventoryModel.stockResult) =>
  Value.Clean(stockRow, { ...picked, key: picked.id, owned: false }) as Stock;

export const newRow = (): Row => ({
  key: crypto.randomUUID(),
  deleted: false,
  attributeValueIds: [],
  price: Number.NaN,
  links: [],
  items: [],
});

const itemsOf = ({ items }: Row) =>
  items.map(({ variantId, quantity }) => ({ variantId, quantity }));

const itemKeys = (items: Row["items"]) =>
  items.map(({ variantId, quantity }) => `${variantId}:${quantity}`).join();

export const switchKind = (
  draft: StockDraft,
  kind: ProductModel.productKind,
  attributes: Attribute[],
  productName: string,
): StockDraft =>
  settle(
    {
      kind,
      layout: kind === "BUNDLE" ? "CUSTOM" : "VARIANT",
      dimension: "COUNT",
      stocks: [],
      variants: draft.variants.map((row) => ({ ...row, links: [], items: [] })),
    },
    attributes,
    productName,
  );

export const withItem = (row: Row, hit: ProductModel.itemHit): Row["items"] =>
  row.items.some(({ variantId }) => variantId === hit.variantId)
    ? row.items.map((item) =>
        item.variantId === hit.variantId
          ? {
              ...item,
              quantity: Math.min(
                item.quantity + 1,
                ProductModel.MAX_ITEM_QUANTITY,
              ),
            }
          : item,
      )
    : [
        ...row.items,
        {
          variantId: hit.variantId,
          productId: hit.productId,
          quantity: 1,
          productName: hit.productName,
          label: hit.variantName ?? hit.sku ?? "",
          price: hit.price,
          image: hit.image,
          available: hit.available,
          stock: hit.stock,
        },
      ];

export const missingItems = (draft: StockDraft) =>
  draft.kind === "BUNDLE"
    ? draft.variants.flatMap((row, index) =>
        row.deleted || row.items.length ? [] : [index],
      )
    : [];

export const newStock = (stock: Partial<Stock> = {}): Stock => ({
  key: crypto.randomUUID(),
  owned: true,
  name: "",
  dimension: "COUNT",
  quantity: Number.NaN,
  lowStockAt: 0,
  ...stock,
});

export const rowLabel = (row: Row, attributes: Attribute[]) =>
  attributes
    .flatMap((attribute) => pickedValue(attribute, row.attributeValueIds) ?? [])
    .map(({ value }) => value)
    .join(" · ");

const titled = (...parts: string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" · ")
    .slice(0, 100) || "Stock";

const named = (stock: Stock, name: string): Stock =>
  stock.named ? stock : { ...stock, name };

function stockFor(
  draft: StockDraft,
  attributes: Attribute[],
  productName: string,
): (row: Row) => Stock | undefined {
  const byKey = new Map(draft.stocks.map((stock) => [stock.key, stock]));
  const users = Map.groupBy(
    draft.variants.flatMap(({ links }) => links),
    ({ stock }) => stock,
  );
  if (draft.layout === "SHARED") {
    const pool = named(
      draft.stocks.find(
        ({ owned, dimension }) => owned && dimension === draft.dimension,
      ) ?? newStock({ key: "shared", dimension: draft.dimension }),
      titled(productName),
    );
    return () => pool;
  }
  if (draft.layout === "ATTRIBUTE") {
    const attribute = attributes.find(({ id }) => id === draft.attributeId);
    return (row) => {
      const value = attribute && pickedValue(attribute, row.attributeValueIds);
      return (
        value &&
        named(
          draft.stocks.find(
            ({ owned, valueId, dimension }) =>
              owned && valueId === value.id && dimension === draft.dimension,
          ) ??
            newStock({
              key: `value:${value.id}`,
              dimension: draft.dimension,
              valueId: value.id,
            }),
          titled(productName, value.value),
        )
      );
    };
  }
  return (row) => {
    const [link] = row.links;
    const current = link && byKey.get(link.stock);
    const key = `own:${row.id ?? row.key}`;
    const own =
      current?.owned &&
      current.dimension === "COUNT" &&
      users.get(current.key)?.length === 1
        ? current
        : (byKey.get(key) ?? newStock({ key }));
    return named(own, titled(productName, rowLabel(row, attributes)));
  };
}

export const settle = (
  draft: StockDraft,
  attributes: Attribute[],
  productName: string,
): StockDraft => {
  if (draft.layout === "CUSTOM") {
    return draft;
  }
  const byKey = new Map(draft.stocks.map((stock) => [stock.key, stock]));
  const pick = stockFor(draft, attributes, productName);
  const stocks = new Map(
    draft.stocks.flatMap((stock) =>
      stock.released ? [[stock.key, stock] as const] : [],
    ),
  );
  const variants = draft.variants.map((row) => {
    if (row.deleted) {
      for (const { stock: key } of row.links) {
        const kept = byKey.get(key);
        if (kept) {
          stocks.set(key, kept);
        }
      }
      return row;
    }
    const stock = pick(row);
    if (!stock) {
      return { ...row, links: [] };
    }
    stocks.set(stock.key, stock);
    const link =
      row.links.find((other) => other.stock === stock.key) ?? row.links[0];
    const sameUnit =
      (link && byKey.get(link.stock)?.dimension) === stock.dimension ||
      !(link && byKey.has(link.stock));
    return {
      ...row,
      links: [
        {
          stock: stock.key,
          quantityPerUnit:
            draft.layout === "VARIANT"
              ? 1
              : (sameUnit && link?.quantityPerUnit) || Number.NaN,
        },
      ],
    };
  });
  const order = new Map(draft.stocks.map(({ key }, index) => [key, index]));
  const rank = ({ key }: Stock) => order.get(key) ?? draft.stocks.length;
  return {
    ...draft,
    stocks: [...stocks.values()].toSorted((a, b) => rank(a) - rank(b)),
    variants,
  };
};

const heldStocks = (draft: StockDraft) => {
  const deleted = usedBy(draft.variants.filter((row) => row.deleted));
  return draft.stocks.filter(
    ({ key, released }) => released || deleted.has(key),
  );
};

const restored = (
  product: Product | undefined,
  draft: StockDraft,
  matches: (saved: StockDraft) => boolean,
): StockDraft | undefined => {
  const saved = stockDraftOf(product);
  if (!(product && matches(saved))) {
    return;
  }
  const links = new Map(saved.variants.map((row) => [row.id, row.links]));
  return {
    ...draft,
    dimension: saved.dimension,
    stocks: saved.stocks,
    variants: draft.variants.map((row) => ({
      ...row,
      links: links.get(row.id) ?? [],
    })),
  };
};

export const switchLayout = (
  product: Product | undefined,
  draft: StockDraft,
  attributes: Attribute[],
  productName: string,
  layout: Layout,
  attributeId?: string,
): StockDraft => {
  const { attributeId: _, ...base } = (layout === "CUSTOM"
    ? draft
    : undefined) ??
    restored(
      product,
      draft,
      (saved) => saved.layout === layout && saved.attributeId === attributeId,
    ) ?? {
      ...draft,
      stocks: heldStocks(draft),
      variants: draft.variants.map((row) =>
        row.deleted
          ? row
          : {
              ...row,
              links: row.links
                .slice(0, 1)
                .map((link) =>
                  draft.stocks.find(({ key }) => key === link.stock)
                    ?.dimension === draft.dimension
                    ? link
                    : { ...link, quantityPerUnit: Number.NaN },
                ),
            },
      ),
    };
  return settle(
    { ...base, layout, ...(attributeId && { attributeId }) },
    attributes,
    productName,
  );
};

export const switchDimension = (
  product: Product | undefined,
  draft: StockDraft,
  attributes: Attribute[],
  productName: string,
  dimension: InventoryModel.stockDimension,
): StockDraft => {
  const back = restored(
    product,
    draft,
    (saved) =>
      saved.layout === draft.layout &&
      saved.attributeId === draft.attributeId &&
      saved.dimension === dimension,
  );
  return settle(
    back ?? {
      ...draft,
      dimension,
      stocks: heldStocks(draft),
      variants: draft.variants.map((row) =>
        row.deleted ? row : { ...row, links: [] },
      ),
    },
    attributes,
    productName,
  );
};

const activeOf = (draft: StockDraft) =>
  draft.variants.filter((row) => !row.deleted);

const usedBy = (rows: Row[]) =>
  new Set(rows.flatMap(({ links }) => links.map(({ stock }) => stock)));

const releasedOf = (draft: StockDraft) =>
  new Set(draft.stocks.flatMap(({ key, released }) => (released ? [key] : [])));

export const releasedStock = (saved: Stock): Stock => ({
  ...saved,
  owned: false,
  productName: null,
  released: true,
});

export const replacedStocks = (
  product: Product | undefined,
  draft: StockDraft,
) => {
  const saved = stockDraftOf(product);
  const used = usedBy(activeOf(draft));
  const kept = new Set(activeOf(draft).map(({ id }) => id));
  const released = releasedOf(draft);
  return saved.stocks.filter(
    ({ key, owned }) =>
      owned &&
      !used.has(key) &&
      !released.has(key) &&
      saved.variants.some(
        ({ id, links }) =>
          kept.has(id) && links.some(({ stock }) => stock === key),
      ),
  );
};

const edit = (
  was: { lowStockAt: number; name: string; quantity: number },
  now: { lowStockAt: number; name: string; quantity: number },
) => ({
  ...(now.name !== was.name && { name: now.name }),
  ...(now.quantity !== was.quantity && { adjust: now.quantity - was.quantity }),
  ...(now.lowStockAt !== was.lowStockAt && { lowStockAt: now.lowStockAt }),
});

const sameLinks = (a: Row["links"], b: Row["links"]) =>
  a.length === b.length &&
  a.every((link) =>
    b.some(
      (other) =>
        other.stock === link.stock &&
        other.quantityPerUnit === link.quantityPerUnit,
    ),
  );

const distinctNames = (stocks: Stock[], taken: string[]) => {
  const names = new Set(taken);
  return stocks.map((stock) => {
    let { name } = stock;
    for (let n = 2; names.has(name); n += 1) {
      name = `${stock.name.slice(0, 99 - String(n).length)} ${n}`;
    }
    names.add(name);
    return { ...stock, name };
  });
};

const usedStocks = (draft: StockDraft) => {
  const used = usedBy(activeOf(draft));
  return draft.stocks.filter(({ key }) => used.has(key));
};

export const sentStock = (draft: StockDraft): StockDraft => ({
  ...draft,
  variants: draft.variants.map((row) =>
    row.deleted ? { ...row, links: [], items: [] } : row,
  ),
});

export const unsentStocks = (draft: StockDraft) => {
  const used = usedBy(activeOf(draft));
  return new Set(
    draft.stocks.flatMap(({ key }, index) => (used.has(key) ? [] : [index])),
  );
};

function stockPayload(draft: StockDraft) {
  const stocks = usedStocks(draft);
  const ids = new Map(
    stocks.flatMap(({ id, key }) => (id ? [[key, id] as const] : [])),
  );
  return {
    stocks,
    create: distinctNames(
      stocks.filter(({ id }) => !id),
      stocks.flatMap(({ id, name }) => (id ? [name] : [])),
    ).map(({ key, name, dimension, quantity, lowStockAt }) => ({
      ref: key,
      name,
      dimension,
      quantity,
      lowStockAt,
    })),
    linksOf: ({ links }: Row) =>
      links.length
        ? links.map(({ stock, quantityPerUnit }) => {
            const inventoryId = ids.get(stock);
            return inventoryId
              ? { inventoryId, quantityPerUnit }
              : { ref: stock, quantityPerUnit };
          })
        : null,
  };
}

export function stockOperations(product: Product, draft: StockDraft) {
  const saved = stockDraftOf(product);
  const savedRows = new Map(saved.variants.map((row) => [row.id, row]));
  const savedStocks = new Map(saved.stocks.map((stock) => [stock.key, stock]));
  const { create, linksOf, stocks } = stockPayload(draft);
  const used = new Set(stocks.map(({ key }) => key));
  const released = releasedOf(draft);
  const update = activeOf(draft).flatMap((row): Update[] => {
    const was = row.id ? savedRows.get(row.id) : undefined;
    if (!(row.id && was)) {
      return [];
    }
    const fields = {
      ...(row.price !== was.price && { price: row.price }),
      ...(row.attributeValueIds.toSorted().join() !==
        was.attributeValueIds.toSorted().join() && {
        attributeValueIds: row.attributeValueIds,
      }),
      ...(!sameLinks(row.links, was.links) && { stock: linksOf(row) }),
      ...(itemKeys(row.items) !== itemKeys(was.items) && {
        items: itemsOf(row),
      }),
    };
    return Object.keys(fields).length ? [{ id: row.id, ...fields }] : [];
  });
  return {
    inventories: {
      create,
      update: stocks.flatMap((stock) => {
        const was = savedStocks.get(stock.key);
        const fields = was && stock.owned ? edit(was, stock) : {};
        return stock.id && Object.keys(fields).length
          ? [{ id: stock.id, ...fields }]
          : [];
      }),
      delete: saved.stocks.flatMap(({ id, key, owned }) =>
        id && owned && !used.has(key) && !released.has(key) ? [id] : [],
      ),
      release: draft.stocks.flatMap(({ id, released: moved }) =>
        id && moved ? [id] : [],
      ),
    },
    variants: {
      update,
      create: activeOf(draft)
        .filter((row) => !row.id)
        .map((row) => ({
          attributeValueIds: row.attributeValueIds,
          price: row.price,
          stock: linksOf(row),
          ...(draft.kind === "BUNDLE" && { items: itemsOf(row) }),
        })),
      delete: draft.variants.flatMap(({ id, deleted }) =>
        id && deleted ? [id] : [],
      ),
    },
  } satisfies Pick<ProductModel.patchBody, "inventories" | "variants">;
}

export const postBodyOf = (
  fields: Omit<ProductModel.postBody, "inventories" | "variants">,
  draft: StockDraft,
): ProductModel.postBody => {
  const { create, linksOf } = stockPayload(draft);
  return {
    ...fields,
    kind: draft.kind,
    ...(create.length && { inventories: create }),
    variants: activeOf(draft).map((row) => ({
      attributeValueIds: row.attributeValueIds,
      price: row.price,
      stock: linksOf(row),
      ...(draft.kind === "BUNDLE" && { items: itemsOf(row) }),
    })),
  };
};

export const availableOf = (row: Row, stocks: Stock[]) =>
  row.links.length
    ? Math.min(
        ...row.links.map(({ stock, quantityPerUnit }) =>
          Math.floor(
            (stocks.find(({ key }) => key === stock)?.quantity ?? Number.NaN) /
              quantityPerUnit,
          ),
        ),
      )
    : null;

const unitFor = (value: number, dimension: InventoryModel.stockDimension) => {
  const units = unitsOf(dimension);
  const best =
    units.findLast(([, ratio]) => value >= ratio && value % ratio === 0) ??
    units[1] ??
    units[0];
  return best?.[0] ?? "";
};

const toBase = (value: number, ratio: number) => {
  const base = value * ratio;
  return Math.abs(base - Math.round(base)) < 1e-6 ? Math.round(base) : base;
};

export function StockInput({
  dimension,
  label,
  onChange,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, "onChange" | "value"> & {
  dimension: InventoryModel.stockDimension;
  label: string;
  onChange: (value: number) => void;
  value: number;
}) {
  const units = unitsOf(dimension);
  const [unit, setUnit] = useState(() => unitFor(value, dimension));
  const ratio = units.find(([name]) => name === unit)?.[1] ?? 1;
  return (
    <div className="flex min-w-0">
      <Input
        aria-label={label}
        autoComplete="off"
        className={`text-right tabular-nums ${units.length > 1 ? "rounded-r-none" : ""}`}
        inputMode="decimal"
        min={0}
        onChange={(e) => onChange(toBase(e.target.valueAsNumber, ratio))}
        placeholder="0"
        step="any"
        type="number"
        value={Number.isNaN(value) ? "" : value / ratio}
        {...props}
      />
      {units.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`${label} unit`}
                className="text-muted-foreground min-w-12 shrink-0 justify-center gap-0.5 rounded-l-none border-l-0 px-1.5 text-sm font-normal"
                type="button"
                variant="outline"
              />
            }
          >
            {unit}
            <ChevronDownIcon className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-20">
            <DropdownMenuRadioGroup
              onValueChange={(next: string) => setUnit(next)}
              value={unit}
            >
              {units.map(([name]) => (
                <DropdownMenuRadioItem
                  className={MENU_ITEM}
                  key={name}
                  value={name}
                >
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
