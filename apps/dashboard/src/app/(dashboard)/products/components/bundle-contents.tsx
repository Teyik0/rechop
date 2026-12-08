import * as ProductModel from "@spice-world/server/modules/products/model";
import { Button } from "@spice-world/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@spice-world/ui/components/combobox";
import { Input } from "@spice-world/ui/components/input";
import { ArrowUpIcon, ImageIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Value } from "typebox/value";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatCount, formatPrice } from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import type { BundleItem, Stock, StockDraft } from "./stock";
import { withItem } from "./stock";

type Row = StockDraft["variants"][number];

const QUANTITY = ProductModel.itemQuantity;

const PAGE = 20;

const itemName = ({
  productName,
  label,
}: Pick<BundleItem, "label" | "productName">) =>
  label ? `${productName} · ${label}` : productName;

const leftText = (available: number | null) =>
  available === null ? "Not tracked" : `${formatCount(available)} left`;

function Thumb({ src }: { src: string | null }) {
  return src ? (
    <img
      alt=""
      className="size-9 shrink-0 rounded-md border object-cover"
      height={36}
      src={src}
      width={36}
    />
  ) : (
    <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md border">
      <ImageIcon className="size-4" />
    </span>
  );
}

function AddItem({
  name,
  onPick,
}: {
  name: string;
  onPick: (hit: ProductModel.itemHit) => void;
}) {
  const { locale } = useLocales();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    query: string;
    hits: ProductModel.itemHit[];
    more: boolean;
  }>({ query: "", hits: [], more: false });
  const request = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(debounce.current), []);
  const search = async (text: string, skip = 0) => {
    request.current += 1;
    const sent = request.current;
    const { data, error } = await api.products.items.get({
      query: { locale, skip, take: PAGE, ...(text && { q: text }) },
    });
    if (error) {
      toastProblem(error.value);
      return;
    }
    if (sent === request.current) {
      setFound((previous) => ({
        query: text,
        hits: skip ? [...previous.hits, ...data] : data,
        more: data.length === PAGE,
      }));
    }
  };
  const searched = found.query === query;
  return (
    <Combobox
      filter={null}
      inputValue={query}
      items={searched ? found.hits : []}
      itemToStringLabel={(hit: ProductModel.itemHit) =>
        itemName({ productName: hit.productName, label: hit.variantName ?? "" })
      }
      onInputValueChange={(next) => {
        setQuery(next);
        request.current += 1;
        clearTimeout(debounce.current);
        debounce.current = setTimeout(() => search(next), 300);
      }}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
        clearTimeout(debounce.current);
        if (next) {
          search("");
        }
      }}
      onValueChange={(hit: ProductModel.itemHit | null) => {
        if (hit) {
          onPick(hit);
        }
      }}
      open={open}
      value={null}
    >
      <ComboboxTrigger
        aria-label={`Add an item to ${name}`}
        render={<Button size="sm" type="button" variant="outline" />}
      >
        <PlusIcon data-icon="inline-start" />
        Add Item
      </ComboboxTrigger>
      <ComboboxContent align="start" className="w-96">
        <ComboboxInput
          placeholder="Search products or SKUs…"
          showTrigger={false}
        />
        <ComboboxEmpty>
          {searched ? "No product matches this search." : "Searching…"}
        </ComboboxEmpty>
        <ComboboxList>
          {(hit: ProductModel.itemHit) => (
            <ComboboxItem key={hit.variantId} value={hit}>
              <span className="flex min-w-0 items-center gap-3">
                <Thumb src={hit.image} />
                <span className="grid min-w-0">
                  <span className="truncate first-letter:uppercase">
                    {itemName({
                      productName: hit.productName,
                      label: hit.variantName ?? hit.sku ?? "",
                    })}
                  </span>
                  <span className="text-muted-foreground truncate text-xs tabular-nums">
                    {formatPrice(hit.price)} · {leftText(hit.available)}
                  </span>
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
        {searched && found.more ? (
          <Button
            className="w-full"
            onClick={() => search(query, found.hits.length)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Show More
          </Button>
        ) : null}
      </ComboboxContent>
    </Combobox>
  );
}

const sellable = (row: Row, stocks: Stock[]) => {
  const draws = [
    ...row.links.map(({ stock, quantityPerUnit }) => {
      const packaging = stocks.find(({ key }) => key === stock);
      return {
        key: stock,
        by: packaging?.name || "its packaging",
        need: quantityPerUnit,
        available: packaging?.quantity ?? Number.NaN,
      };
    }),
    ...row.items.flatMap((item) =>
      item.stock.map(({ inventoryId, quantityPerUnit, available }) => ({
        key: inventoryId,
        by: itemName(item),
        need: item.quantity * quantityPerUnit,
        available,
      })),
    ),
  ];
  const limits = [...Map.groupBy(draws, ({ key }) => key).values()].map(
    (shared) => ({
      by: [...new Set(shared.map(({ by }) => by))].join(" and "),
      units: Math.floor(
        (shared[0]?.available ?? Number.NaN) /
          shared.reduce((sum, { need }) => sum + need, 0),
      ),
    }),
  );
  if (limits.some(({ units }) => Number.isNaN(units))) {
    return "unknown";
  }
  return limits.toSorted((a, b) => a.units - b.units)[0] ?? null;
};

const sellableText = (limit: ReturnType<typeof sellable>) => {
  if (limit === "unknown") {
    return "Can sell: set every quantity to know";
  }
  return limit
    ? `Can sell ${formatCount(Math.max(limit.units, 0))}, limited by ${limit.by}`
    : "Not tracked: always available";
};

function Summary({ row, stocks }: { row: Row; stocks: Stock[] }) {
  const value = row.items.reduce(
    (sum, { price, quantity }) =>
      sum + price * (Number.isNaN(quantity) ? 0 : quantity),
    0,
  );
  const saving =
    value > 0 && Number.isFinite(row.price) && row.price < value
      ? Math.round((1 - row.price / value) * 100)
      : 0;
  const limit = sellable(row, stocks);
  return (
    <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
      <span>Contents value {formatPrice(value)}</span>
      {Number.isFinite(row.price) ? (
        <span>
          Bundle price {formatPrice(row.price)}
          {saving ? ` (−${saving} %)` : ""}
        </span>
      ) : null}
      <span>{sellableText(limit)}</span>
    </p>
  );
}

export function BundleContents({
  name,
  onChange,
  path,
  row,
  showErrors,
  stocks,
}: {
  name: string;
  onChange: (items: Row["items"]) => void;
  path: string;
  row: Row;
  showErrors: boolean;
  stocks: Stock[];
}) {
  const { items } = row;
  const setQuantity = (index: number, quantity: number) =>
    onChange(
      items.map((item, i) => (i === index ? { ...item, quantity } : item)),
    );
  const moveUp = (index: number) =>
    onChange(
      items.map((item, i) => {
        if (i === index - 1) {
          return items[index] as BundleItem;
        }
        return i === index ? (items[index - 1] as BundleItem) : item;
      }),
    );
  const empty = showErrors && !items.length;
  return (
    <div
      aria-label={`Contents of ${name}`}
      className={`col-span-full grid gap-3 rounded-lg border p-3 ${empty ? "border-destructive" : ""}`}
      role="group"
    >
      {items.length ? (
        <ul className="grid gap-2">
          {items.map((item, i) => (
            <li
              className="grid grid-cols-[2.25rem_minmax(0,1fr)_5.5rem_5rem_6rem_4rem] items-center gap-x-3"
              key={item.variantId}
            >
              <Thumb src={item.image} />
              <span className="grid min-w-0">
                <span className="truncate text-sm first-letter:uppercase">
                  {item.productName}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                  {item.label || "Default"}
                </span>
              </span>
              <span className="text-muted-foreground text-right text-sm tabular-nums">
                {formatPrice(item.price)}
              </span>
              <Input
                aria-invalid={
                  showErrors && !Value.Check(QUANTITY, item.quantity)
                }
                aria-label={`Units of ${itemName(item)} in ${name}`}
                autoComplete="off"
                className="text-right tabular-nums"
                id={`${path}.items[${i}].quantity`}
                inputMode="numeric"
                max={ProductModel.MAX_ITEM_QUANTITY}
                min={1}
                onChange={(e) => setQuantity(i, e.target.valueAsNumber)}
                step={1}
                type="number"
                value={Number.isNaN(item.quantity) ? "" : item.quantity}
              />
              <span className="text-muted-foreground text-right text-xs tabular-nums">
                {leftText(item.available)}
              </span>
              <span className="flex justify-end">
                {i ? (
                  <Button
                    aria-label={`Move ${itemName(item)} up`}
                    onClick={() => moveUp(i)}
                    size="icon-sm"
                    title="Move up"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowUpIcon />
                  </Button>
                ) : null}
                <Button
                  aria-label={`Take ${itemName(item)} out of ${name}`}
                  onClick={() =>
                    onChange(items.filter((other) => other !== item))
                  }
                  size="icon-sm"
                  title="Take out"
                  type="button"
                  variant="ghost"
                >
                  <XIcon />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p
          className={`text-sm ${empty ? "text-destructive" : "text-muted-foreground"}`}
          id={`${path}.items`}
        >
          Add the products this bundle holds: its stock follows theirs.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {items.length < ProductModel.MAX_BUNDLE_ITEMS ? (
          <AddItem name={name} onPick={(hit) => onChange(withItem(row, hit))} />
        ) : (
          <span className="text-muted-foreground text-sm">
            A bundle holds up to {ProductModel.MAX_BUNDLE_ITEMS} items.
          </span>
        )}
        {items.length ? <Summary row={row} stocks={stocks} /> : null}
      </div>
    </div>
  );
}
