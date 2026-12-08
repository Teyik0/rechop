import * as InventoryModel from "@spice-world/server/modules/inventories/model";
import * as ProductModel from "@spice-world/server/modules/products/model";
import { SKIP_MAX } from "@spice-world/server/modules/shared";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_ITEM,
  MENU_LABEL,
} from "@spice-world/ui/components/dropdown-menu";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@spice-world/ui/components/field";
import { Input } from "@spice-world/ui/components/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import {
  ChevronDownIcon,
  EllipsisIcon,
  PackageOpenIcon,
  PackagePlusIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatPrice,
  formatStock,
  label,
} from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import { variantName } from "./product-quick-edit";
import type { Product } from "./product-view";
import { productView } from "./product-view";
import type { Layout, Stock, StockDraft } from "./stock";
import {
  availableOf,
  DIMENSIONS,
  linkedStock,
  newRow,
  newStock,
  releasedStock,
  replacedStocks,
  settle,
  stockDraftOf,
  StockInput,
  switchDimension,
  switchLayout,
  withComponent,
} from "./stock";

type Row = StockDraft["variants"][number];
type Attribute = Product["category"]["attributes"][number];

const LIST = new Intl.ListFormat("en");

const LAYOUT_TEXT = {
  VARIANT: "Each variant counts its own units, like the sizes of a shirt.",
  SHARED:
    "Every variant takes an amount from one stock, like sachets of a spice sold by weight.",
  ATTRIBUTE:
    "Variants with the same value take an amount from the same stock, like the sachets of one origin.",
  CUSTOM:
    "Each variant draws from the stocks you link: several for a kit, another product’s for a bundle, none to sell without counting.",
} as const satisfies Record<Layout, string>;

export const layoutText = ({ layout }: StockDraft) => LAYOUT_TEXT[layout];

const perAttribute = (name = "attribute") =>
  `Per ${name.charAt(0).toUpperCase()}${name.slice(1)}`;

const layoutTitle = ({ attributeId, layout }: StockDraft, shape: Attribute[]) =>
  ({
    VARIANT: "Per Variant",
    SHARED: "Shared",
    ATTRIBUTE: perAttribute(shape.find(({ id }) => id === attributeId)?.name),
    CUSTOM: "Custom",
  })[layout];

export const replacedText = (product: Product | undefined, draft: StockDraft) =>
  LIST.format(
    replacedStocks(product, draft).map(
      ({ name, quantity, dimension }) =>
        `${name} (${formatStock(quantity, dimension)})`,
    ),
  );

const countOf = (available: number | null) => {
  if (available === null) {
    return "Not tracked";
  }
  return Number.isFinite(available) ? formatCount(available) : "—";
};

const PRICE = ProductModel.variantCreate.properties.price;
const { stockAmount: AMOUNT, quantityPerUnit: PER_UNIT } = InventoryModel;
const QUANTITY = ProductModel.componentQuantity;

const fits = (schema: TSchema, amounts: number[]) =>
  amounts.every((n) => Value.Check(schema, n));

const incomplete = (draft: StockDraft) => {
  const rows = draft.variants.filter((row) => !row.deleted);
  const links = rows.flatMap((row) => row.links);
  const used = draft.stocks.filter(({ key }) =>
    links.some(({ stock }) => stock === key),
  );
  return !(
    fits(
      PRICE,
      rows.map((row) => row.price),
    ) &&
    fits(
      PER_UNIT,
      links.map(({ quantityPerUnit }) => quantityPerUnit),
    ) &&
    fits(
      QUANTITY,
      rows.flatMap((row) => row.components.map(({ quantity }) => quantity)),
    ) &&
    fits(
      AMOUNT,
      used.flatMap((stock) => [stock.quantity, stock.lowStockAt]),
    ) &&
    used.every(({ name }) => name.trim())
  );
};

function PriceInput({
  onChange,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, "onChange" | "value"> & {
  onChange: (cents: number) => void;
  value: number;
}) {
  return (
    <Input
      autoComplete="off"
      className="text-right tabular-nums"
      inputMode="decimal"
      min={0}
      onChange={(e) => onChange(Math.round(e.target.valueAsNumber * 100))}
      placeholder="0.00"
      step={0.01}
      type="number"
      value={Number.isNaN(value) ? "" : value / 100}
      {...props}
    />
  );
}

function AttributePicker({
  attributes,
  invalid,
  name,
  onChange,
  path,
  taken,
  value,
}: {
  attributes: Product["category"]["attributes"];
  invalid: boolean;
  name: string;
  onChange: (ids: string[]) => void;
  path: string;
  taken: string[][];
  value: string[];
}) {
  const open = (attributeId: string, id: string) => {
    const picks = attributes.map((attribute) =>
      attribute.id === attributeId
        ? id
        : attribute.values.find((v) => value.includes(v.id))?.id,
    );
    const free = attributes.reduce(
      (n, { values }, i) => (picks[i] ? n : n * values.length),
      1,
    );
    const clashes = taken.filter((ids) =>
      picks.every((pick) => !pick || ids.includes(pick)),
    ).length;
    return clashes < free;
  };
  if (!attributes.length) {
    return null;
  }
  return (
    <div className="flex min-w-0 flex-wrap gap-1.5" id={path}>
      {attributes.map((attribute) => {
        const ids = new Set(attribute.values.map(({ id }) => id));
        const selected = attribute.values.find(({ id }) => value.includes(id));
        return (
          <DropdownMenu key={attribute.id}>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-invalid={invalid && !selected}
                  aria-label={`${name} ${attribute.name}`}
                  className="min-w-0 font-normal"
                  size="sm"
                  type="button"
                  variant="outline"
                />
              }
            >
              <span className={selected ? "truncate" : "text-muted-foreground"}>
                {selected?.value ?? label(attribute.name)}
              </span>
              <ChevronDownIcon className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="max-h-80">
              <DropdownMenuGroup>
                <DropdownMenuLabel className={MENU_LABEL}>
                  {label(attribute.name)}
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  onValueChange={(id: string) =>
                    onChange([...value.filter((v) => !ids.has(v)), id])
                  }
                  value={selected?.id ?? ""}
                >
                  {attribute.values
                    .filter(
                      ({ id }) => id === selected?.id || open(attribute.id, id),
                    )
                    .map(({ id, value: text }) => (
                      <DropdownMenuRadioItem
                        className={MENU_ITEM}
                        key={id}
                        value={id}
                      >
                        {text}
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </div>
  );
}

type Invalid = (n: number, schema?: TSchema) => boolean;

function StockMenu({
  children,
  label: text,
  onChange,
  options,
  value,
  ...props
}: Omit<ComponentProps<typeof Button>, "onChange" | "value"> & {
  label: string;
  onChange: (value: string) => void;
  options: (readonly [value: string, text: string])[];
  value: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            className="w-full min-w-0 justify-between font-normal"
            type="button"
            variant="outline"
            {...props}
          />
        }
      >
        <span className="truncate">{children}</span>
        <ChevronDownIcon className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel className={MENU_LABEL}>{text}</DropdownMenuLabel>
          <DropdownMenuRadioGroup onValueChange={onChange} value={value}>
            {options.map(([option, name]) => (
              <DropdownMenuRadioItem
                className={MENU_ITEM}
                key={option}
                value={option}
              >
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OwnStockCells({
  invalid,
  name,
  onChange,
  path,
  stock,
}: {
  invalid: Invalid;
  name: string;
  onChange: (patch: Partial<Stock>) => void;
  path: string;
  stock?: Stock;
}) {
  return (["quantity", "lowStockAt"] as const).map((key) => (
    <StockInput
      aria-invalid={invalid(stock?.[key] ?? Number.NaN)}
      dimension="COUNT"
      id={`${path}.${key}`}
      key={key}
      label={`${name} ${key === "quantity" ? "in stock" : "low stock at"}`}
      onChange={(n) => onChange({ [key]: n })}
      value={stock?.[key] ?? Number.NaN}
    />
  ));
}

const stockName = (stock?: Stock) => stock?.name || "Unnamed stock";

const shortName = (stock: Stock | undefined, productName: string) =>
  stock?.owned && stock.name.startsWith(`${productName} · `)
    ? stock.name.slice(productName.length + 3)
    : stockName(stock);

function DrawsFrom({
  label: text,
  onChange,
  productName,
  stocks,
  value,
}: {
  label: string;
  onChange: (stock: Stock) => void;
  productName: string;
  stocks: Stock[];
  value?: Stock;
}) {
  return (
    <Combobox
      isItemEqualToValue={(item: Stock, picked: Stock) =>
        item.key === picked.key
      }
      items={stocks}
      itemToStringLabel={stockName}
      onValueChange={(picked: Stock | null) => {
        if (picked) {
          onChange(picked);
        }
      }}
      value={value ?? null}
    >
      <ComboboxTrigger
        aria-label={text}
        render={
          <Button
            className="w-full min-w-0 justify-between font-normal"
            size="sm"
            title={stockName(value)}
            type="button"
            variant="outline"
          />
        }
      >
        <span className="truncate first-letter:uppercase">
          {shortName(value, productName)}
        </span>
      </ComboboxTrigger>
      <ComboboxContent align="end" className="w-96">
        <ComboboxInput placeholder="Search stocks…" showTrigger={false} />
        <ComboboxEmpty>No stock matches this name.</ComboboxEmpty>
        <ComboboxList>
          {(stock: Stock) => (
            <ComboboxItem key={stock.key} value={stock}>
              <span className="grid min-w-0">
                <span className="text-pretty first-letter:uppercase">
                  {shortName(stock, productName)}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                  {formatStock(stock.quantity, stock.dimension)} ·{" "}
                  {stock.owned
                    ? "this product"
                    : (stock.productName ?? "shared")}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

interface ComponentOption {
  detail: string;
  id: string;
  label: string;
  variant?: Product["variants"][number];
}

function AddProduct({
  name,
  onPick,
  ownerId,
}: {
  name: string;
  onPick: (component: Product, variant: Product["variants"][number]) => void;
  ownerId?: string;
}) {
  const { locale } = useLocales();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    query: string;
    products: ProductModel.productListItem[];
  }>({ query: "", products: [] });
  const [picked, setPicked] = useState<Product>();
  const request = useRef(0);
  const session = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(debounce.current), []);
  const search = async (text: string) => {
    request.current += 1;
    const id = request.current;
    const { data, error } = await api.products.get({
      query: { locale, take: 20, ...(text && { name: text }) },
    });
    if (error) {
      toastProblem(error.value);
      return;
    }
    if (id === request.current) {
      setFound({
        query: text,
        products: data
          .map(ProductModel.adminView)
          .filter(({ id: other }) => other !== ownerId),
      });
    }
  };
  const choose = async (id: string) => {
    session.current += 1;
    const opened = session.current;
    const { data, error } = await api
      .products({ id })
      .get({ query: { locale } });
    if (error) {
      toastProblem(error.value);
      return;
    }
    if (opened === session.current) {
      setQuery("");
      setPicked(productView(ProductModel.adminView(data), locale));
    }
  };
  const options: ComponentOption[] = picked
    ? picked.variants.flatMap((variant) =>
        variant.components
          ? []
          : [
              {
                id: variant.id,
                label: variantName(variant),
                detail: formatPrice(variant.price),
                variant,
              },
            ],
      )
    : (found.query === query ? found.products : []).map((product) => ({
        id: product.id,
        label: product.name,
        detail: `${formatCount(product.variantCount)} ${product.variantCount === 1 ? "variant" : "variants"}`,
      }));
  const emptyText = (() => {
    if (picked) {
      return picked.variants.some((variant) => !variant.components)
        ? "No variant of this product matches the search."
        : "Every variant of this product is a pack, and a pack cannot hold another one.";
    }
    return found.query === query
      ? "No product matches this name."
      : "Searching…";
  })();
  return (
    <Combobox
      filter={picked ? undefined : null}
      inputValue={query}
      items={options}
      itemToStringLabel={(option: ComponentOption) => option.label}
      onInputValueChange={(next) => {
        setQuery(next);
        request.current += 1;
        clearTimeout(debounce.current);
        if (!picked) {
          debounce.current = setTimeout(() => search(next), 300);
        }
      }}
      onOpenChange={(next, details) => {
        if (!(next || picked) && details.reason === "item-press") {
          details.cancel();
          return;
        }
        setOpen(next);
        setQuery("");
        clearTimeout(debounce.current);
        if (next) {
          search("");
        } else {
          session.current += 1;
          setPicked(undefined);
        }
      }}
      onValueChange={(option: ComponentOption | null) => {
        if (option?.variant && picked) {
          onPick(picked, option.variant);
        } else if (option) {
          choose(option.id);
        }
      }}
      open={open}
      value={null}
    >
      <ComboboxTrigger
        aria-label={`Add a product to ${name}`}
        render={<Button size="xs" type="button" variant="ghost" />}
      >
        <PackagePlusIcon data-icon="inline-start" />
        Add a Product
      </ComboboxTrigger>
      <ComboboxContent align="start" className="w-80">
        <ComboboxInput
          placeholder={
            picked ? `Pick a variant of ${picked.name}…` : "Search products…"
          }
          showTrigger={false}
        />
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(option: ComponentOption) => (
            <ComboboxItem key={option.id} value={option}>
              <span className="grid min-w-0">
                <span className="truncate first-letter:uppercase">
                  {option.label}
                </span>
                <span className="text-muted-foreground truncate text-xs tabular-nums">
                  {option.detail}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const COUNTED_WITH_HELD = "Counted with the products it holds";

const trackingOf = (row: Row, stocks: Stock[]) => {
  if (row.components.length) {
    return COUNTED_WITH_HELD;
  }
  return row.links.length
    ? `${countOf(availableOf(row, stocks))} available`
    : "Not tracked: always available";
};

function LinkCells({
  custom,
  invalid,
  name,
  onChange,
  path,
  productName,
  row,
  stocks,
}: {
  custom: boolean;
  invalid: Invalid;
  name: string;
  onChange: (links: Row["links"]) => void;
  path: string;
  productName: string;
  row: Row;
  stocks: Stock[];
}) {
  const free = stocks.filter(
    ({ key }) => !row.links.some(({ stock }) => stock === key),
  );
  const setLink = (index: number, patch: Partial<Row["links"][number]>) =>
    onChange(
      row.links.map((link, i) => (i === index ? { ...link, ...patch } : link)),
    );
  return (
    <div className="col-span-2 grid gap-2">
      {row.links.map((link, i) => {
        const stock = stocks.find(({ key }) => key === link.stock);
        return (
          <div
            className="grid grid-cols-[9rem_13rem] items-center gap-x-4"
            key={link.stock}
          >
            <StockInput
              aria-invalid={invalid(link.quantityPerUnit, PER_UNIT)}
              dimension={stock?.dimension ?? "COUNT"}
              id={`${path}.links[${i}].quantityPerUnit`}
              key={stock?.dimension}
              label={`${name} per sale${custom ? ` of ${stock?.name || "stock"}` : ""}`}
              onChange={(quantityPerUnit) => setLink(i, { quantityPerUnit })}
              value={link.quantityPerUnit}
            />
            {custom ? (
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
                <DrawsFrom
                  label={`${name} stock ${i + 1}`}
                  onChange={(picked) =>
                    setLink(i, {
                      stock: picked.key,
                      ...(picked.dimension === stock?.dimension
                        ? {}
                        : { quantityPerUnit: Number.NaN }),
                    })
                  }
                  productName={productName}
                  stocks={[...(stock ? [stock] : []), ...free]}
                  value={stock}
                />
                <Button
                  aria-label={`Unlink ${stock?.name || "stock"} from ${name}`}
                  onClick={() =>
                    onChange(row.links.filter((_, other) => other !== i))
                  }
                  size="icon-sm"
                  title="Unlink"
                  type="button"
                  variant="ghost"
                >
                  <XIcon />
                </Button>
              </div>
            ) : (
              <span className="text-muted-foreground text-right text-sm tabular-nums">
                {row.components.length
                  ? COUNTED_WITH_HELD
                  : countOf(availableOf(row, stocks))}
              </span>
            )}
          </div>
        );
      })}
      {custom ? (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          <span>{trackingOf(row, stocks)}</span>
          {free[0] ? (
            <Button
              onClick={() =>
                onChange([
                  ...row.links,
                  { stock: free[0]?.key ?? "", quantityPerUnit: Number.NaN },
                ])
              }
              size="xs"
              type="button"
              variant="ghost"
            >
              <PlusIcon data-icon="inline-start" />
              Draw From a Stock
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function VariantStock({
  invalid,
  layout,
  name,
  onChange,
  onStock,
  path,
  productName,
  row,
  stocks,
}: {
  invalid: Invalid;
  layout: Layout;
  name: string;
  onChange: (patch: Partial<Row>) => void;
  onStock: (key: string, patch: Partial<Stock>) => void;
  path: string;
  productName: string;
  row: Row;
  stocks: Stock[];
}) {
  if (row.deleted) {
    return <span className="text-muted-foreground col-span-2 text-sm">—</span>;
  }
  if (layout === "VARIANT") {
    const own = stocks.find(({ key }) => key === row.links[0]?.stock);
    return (
      <OwnStockCells
        invalid={invalid}
        name={name}
        onChange={(patch) => onStock(own?.key ?? "", patch)}
        path={path}
        stock={own}
      />
    );
  }
  return (
    <LinkCells
      custom={layout === "CUSTOM"}
      invalid={invalid}
      name={name}
      onChange={(links) => onChange({ links })}
      path={path}
      productName={productName}
      row={row}
      stocks={stocks}
    />
  );
}

function VariantRow({
  addProduct,
  attributes,
  cols,
  index,
  invalid,
  layout,
  onChange,
  onStock,
  onToggle,
  pick,
  productName,
  row,
  saved,
  showErrors,
  stocks,
  taken,
}: {
  addProduct: (name: string) => ReactNode;
  attributes: Attribute[];
  cols: string;
  index: number;
  invalid: Invalid;
  layout: Layout;
  onChange: (patch: Partial<Row>) => void;
  onStock: (key: string, patch: Partial<Stock>) => void;
  onToggle: () => void;
  pick: boolean;
  productName: string;
  row: Row;
  saved?: Product["variants"][number];
  showErrors: boolean;
  stocks: Stock[];
  taken: string[][];
}) {
  const name = saved ? variantName(saved) : `New variant ${index + 1}`;
  const path = `stock.variants[${index}]`;
  const { deleted } = row;
  return (
    <div
      className={`${cols} ${deleted ? "opacity-50" : ""} ${saved ? "" : "bg-muted/60 -mx-2 rounded-lg px-2 py-2"}`}
    >
      {pick ? (
        <div className="grid min-w-0 gap-1">
          <AttributePicker
            attributes={attributes}
            invalid={showErrors}
            name={name}
            onChange={(attributeValueIds) => onChange({ attributeValueIds })}
            path={`${path}.attributeValueIds`}
            taken={taken}
            value={row.attributeValueIds}
          />
          {saved ? (
            <span className="text-muted-foreground truncate text-xs">
              Was {name}
            </span>
          ) : null}
        </div>
      ) : (
        <span className="min-w-0 truncate text-sm">
          <span className={deleted ? "line-through" : undefined}>{name}</span>
          {deleted ? (
            <span className="text-destructive ml-2 text-xs">
              Deleted on save
            </span>
          ) : null}
        </span>
      )}
      <PriceInput
        aria-invalid={invalid(row.price, PRICE)}
        aria-label={`${name} price`}
        disabled={deleted}
        id={`${path}.price`}
        onChange={(price) => onChange({ price })}
        value={row.price}
      />
      <VariantStock
        invalid={invalid}
        layout={layout}
        name={name}
        onChange={onChange}
        onStock={onStock}
        path={path}
        productName={productName}
        row={row}
        stocks={stocks}
      />
      <Button
        aria-label={deleted ? `Keep ${name}` : `Delete ${name}`}
        onClick={onToggle}
        size="icon-sm"
        title={deleted ? "Keep" : "Delete"}
        type="button"
        variant="ghost"
      >
        {deleted ? <Undo2Icon /> : <Trash2Icon />}
      </Button>
      {deleted ? null : (
        <div className="text-muted-foreground col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {row.components.map((held, i) => (
            <span
              className="bg-muted/60 text-foreground inline-flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-1"
              key={held.variantId}
            >
              <Input
                aria-invalid={invalid(held.quantity, QUANTITY)}
                aria-label={`Units of ${held.label} in ${name}`}
                autoComplete="off"
                className="h-6 w-14 px-1.5 text-right text-xs tabular-nums"
                id={`${path}.components[${i}].quantity`}
                inputMode="numeric"
                max={1000}
                min={1}
                onChange={(e) =>
                  onChange({
                    components: row.components.map((other) =>
                      other === held
                        ? { ...other, quantity: e.target.valueAsNumber }
                        : other,
                    ),
                  })
                }
                step={1}
                type="number"
                value={Number.isNaN(held.quantity) ? "" : held.quantity}
              />
              <span className="min-w-0 truncate first-letter:uppercase">
                × {held.label}
              </span>
              <Button
                aria-label={`Take ${held.label} out of ${name}`}
                onClick={() =>
                  onChange({
                    components: row.components.filter(
                      (other) => other !== held,
                    ),
                  })
                }
                size="icon-xs"
                title="Take out"
                type="button"
                variant="ghost"
              >
                <XIcon />
              </Button>
            </span>
          ))}
          {addProduct(name)}
        </div>
      )}
    </div>
  );
}

const attributesInUse = (category: Product["category"], product?: Product) => {
  const changed = product !== undefined && category.id !== product.categoryId;
  const used = new Set(
    changed
      ? []
      : product?.variants.flatMap(({ attributeValues }) =>
          attributeValues.map(({ attributeId }) => attributeId),
        ),
  );
  return {
    pickable: used.size
      ? category.attributes.filter(({ id }) => used.has(id))
      : category.attributes,
    repick: changed || (!used.size && category.attributes.length > 0),
  };
};

const names = (attributes: Attribute[]) =>
  LIST.format(attributes.map(({ name }) => name));

const hasValueOf = (row: Row) => (attribute: Attribute) =>
  attribute.values.some(({ id }) => row.attributeValueIds.includes(id));

const initialShape = (attributes: Attribute[], rows: Row[], bare: boolean) => {
  const picked = attributes.filter((attribute) =>
    rows.some((row) => hasValueOf(row)(attribute)),
  );
  return (picked.length || bare ? picked : attributes).map(({ id }) => id);
};

function VariantAttributes({
  attributes,
  onChange,
  relabels,
  shape,
}: {
  attributes: Attribute[];
  onChange: (ids: string[]) => void;
  relabels: boolean;
  shape: Attribute[];
}) {
  if (!attributes.length) {
    return null;
  }
  return (
    <Field>
      <FieldLabel id="variant-attributes">Vary By</FieldLabel>
      <ToggleGroup
        aria-labelledby="variant-attributes"
        className="flex-wrap"
        multiple
        onValueChange={onChange}
        size="sm"
        spacing={1.5}
        value={shape.map(({ id }) => id)}
        variant="outline"
      >
        {attributes.map(({ id, name }) => (
          <ToggleGroupItem
            className="data-pressed:border-primary data-pressed:bg-primary data-pressed:text-primary-foreground"
            key={id}
            value={id}
          >
            {label(name)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <FieldDescription>
        {relabels
          ? "Saving renames the existing variants. Paid orders keep the name they were sold under; a variant in a pending checkout keeps its values until the order is paid or cancelled."
          : "Every variant takes one value for each attribute picked here, so customers choose them the same way."}
      </FieldDescription>
    </Field>
  );
}

const fullText = (
  category: Product["category"],
  shape: Attribute[],
  rows: number,
) => {
  if (!category.attributes.length) {
    return `${label(category.name)} has no attributes: its products have a single variant.`;
  }
  if (shape.length) {
    return `Every combination of ${names(shape)} has its variant.`;
  }
  return rows > 1 ? null : "Pick what the variants vary by to add more.";
};

function useVariantShape(
  category: Product["category"],
  onChange: (value: StockDraft) => void,
  value: StockDraft,
  product?: Product,
) {
  const { attributes } = category;
  const active = value.variants.filter((row) => !row.deleted);
  const { pickable, repick } = attributesInUse(category, product);
  const [chosen, setChosen] = useState(() =>
    initialShape(
      attributes,
      active,
      product !== undefined && category.id === product.categoryId,
    ),
  );
  const shape = attributes.filter(({ id }) => chosen.includes(id));
  const reshaped =
    repick ||
    shape.length !== pickable.length ||
    shape.some((attribute) => !pickable.includes(attribute)) ||
    active.some((row) => row.id && !shape.every(hasValueOf(row)));
  const varyBy = (ids: string[]) => {
    setChosen(ids);
    const saved = new Map(
      product?.variants.map(({ id, attributeValues }) => [
        id,
        attributeValues.map(({ id: valueId }) => valueId),
      ]),
    );
    onChange({
      ...value,
      variants: value.variants.map((row) =>
        row.deleted
          ? row
          : {
              ...row,
              attributeValueIds: attributes
                .filter(({ id }) => ids.includes(id))
                .flatMap(({ values }) => {
                  const own =
                    values.find(({ id }) =>
                      row.attributeValueIds.includes(id),
                    ) ??
                    values.find(({ id }) =>
                      saved.get(row.id ?? "")?.includes(id),
                    );
                  return own ? [own.id] : [];
                }),
            },
      ),
    });
  };
  const unpicked = active.filter(
    (row) => (!row.id || reshaped) && !shape.every(hasValueOf(row)),
  ).length;
  const duplicates =
    active.length -
    new Set(
      active.map(({ attributeValueIds }) =>
        attributeValueIds.toSorted().join(),
      ),
    ).size;
  return {
    duplicates,
    relabels: product !== undefined && reshaped,
    repick: reshaped,
    shape,
    unpicked,
    varyBy,
  };
}

const missingText = (
  count: number,
  duplicates: number,
  rows: number,
  shape: Attribute[],
) => {
  if (!shape.length) {
    return rows > 1
      ? "Pick what the variants vary by, or keep a single variant: without an attribute they cannot be told apart."
      : null;
  }
  if (count) {
    return `Pick ${names(shape)} for ${count === 1 ? "1 variant" : `${count} variants`}: every variant varies by the same attributes.`;
  }
  return duplicates
    ? `${duplicates === 1 ? "1 variant has" : `${duplicates} variants have`} the same values as another: change a value or delete one.`
    : null;
};

function MissingValues({
  count,
  duplicates,
  rows,
  shape,
  showErrors,
}: {
  count: number;
  duplicates: number;
  rows: number;
  shape: Attribute[];
  showErrors: boolean;
}) {
  const text = missingText(count, duplicates, rows, shape);
  return (
    <p
      aria-live="polite"
      className={`text-sm text-pretty empty:hidden ${showErrors ? "text-destructive" : "text-warning"}`}
    >
      {text || null}
    </p>
  );
}

export function StockLayoutMenu({
  category,
  onChange,
  product,
  productName,
  value,
}: {
  category?: Product["category"];
  onChange: (value: StockDraft) => void;
  product?: Product;
  productName: string;
  value: StockDraft;
}) {
  const attributes = category?.attributes ?? [];
  const shape = attributes.filter((attribute) =>
    value.variants.some((row) => !row.deleted && hasValueOf(row)(attribute)),
  );
  const options = [
    ["VARIANT", "Per Variant"],
    ["SHARED", "Shared"],
    ...shape.map(({ id, name }) => [`ATTRIBUTE:${id}`, perAttribute(name)]),
    ["CUSTOM", "Custom"],
  ] as [string, string][];
  return (
    <StockMenu
      aria-label="Stock tracking"
      className="w-auto min-w-36 justify-between font-normal"
      label="Stock Tracking"
      onChange={(next) => {
        const [layout, attributeId] = next.split(":");
        if (
          layout === "VARIANT" ||
          layout === "SHARED" ||
          layout === "ATTRIBUTE" ||
          layout === "CUSTOM"
        ) {
          onChange(
            switchLayout(
              product,
              value,
              attributes,
              productName,
              layout,
              attributeId,
            ),
          );
        }
      }}
      options={options}
      size="sm"
      value={
        value.layout === "ATTRIBUTE"
          ? `ATTRIBUTE:${value.attributeId}`
          : value.layout
      }
    >
      {layoutTitle(value, attributes)}
    </StockMenu>
  );
}

function DimensionMenu({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (dimension: InventoryModel.stockDimension) => void;
  value: InventoryModel.stockDimension;
}) {
  return (
    <StockMenu
      id={id}
      label="Counted By"
      onChange={(next) => {
        const dimension = DIMENSIONS.find((d) => d === next);
        if (dimension && dimension !== value) {
          onChange(dimension);
        }
      }}
      options={DIMENSIONS.map((dimension) => [dimension, label(dimension)])}
      value={value}
    >
      {label(value)}
    </StockMenu>
  );
}

const PICK_PAGE = 50;

interface StockPage {
  more: boolean;
  query: string;
  skip: number;
  stocks: InventoryModel.stockResult[];
}

function ExistingStocks({
  onPick,
  ownerId,
  taken,
}: {
  onPick: (stock: Stock) => void;
  ownerId?: string;
  taken: Set<string>;
}) {
  const [list, setList] = useState<StockPage>({
    query: "",
    stocks: [],
    skip: 0,
    more: false,
  });
  const [name, setName] = useState("");
  const request = useRef(0);
  const loading = useRef<boolean>(false);
  const [searching, setSearching] = useState(false);
  const free = ({ id, productId }: InventoryModel.stockResult) =>
    !taken.has(id) && productId !== ownerId;
  const fetchPage = async (
    query: string,
    skip: number,
    id: number,
  ): Promise<StockPage | undefined> => {
    const { data, error } = await api.inventories.get({
      query: { skip, take: PICK_PAGE, ...(query && { name: query }) },
    });
    if (error) {
      toastProblem(error.value);
      return;
    }
    const page = {
      query,
      stocks: data.filter(free),
      skip: skip + data.length,
      more: data.length === PICK_PAGE && skip + data.length <= SKIP_MAX,
    };
    if (
      !page.more ||
      page.stocks.length >= PICK_PAGE / 2 ||
      id !== request.current
    ) {
      return page;
    }
    const rest = await fetchPage(query, page.skip, id);
    return rest ? { ...rest, stocks: [...page.stocks, ...rest.stocks] } : page;
  };
  const load = async (query: string, from?: StockPage) => {
    if (!from) {
      request.current += 1;
      setSearching(true);
    }
    const id = request.current;
    loading.current = true;
    const page = await fetchPage(query, from?.skip ?? 0, id);
    if (id !== request.current) {
      return;
    }
    loading.current = false;
    setSearching(false);
    if (page) {
      setList(
        from
          ? {
              ...page,
              stocks: [
                ...new Map(
                  [...from.stocks, ...page.stocks].map((stock) => [
                    stock.id,
                    stock,
                  ]),
                ).values(),
              ],
            }
          : page,
      );
    }
  };
  const loadable = !searching && list.query === name && list.more;
  const emptyText =
    (searching && "Searching stocks…") ||
    (loadable && "None in the stocks loaded so far.") ||
    (name && "No other stock matches this name.") ||
    "No other stock yet: create shared ones under Stocks.";
  return (
    <Combobox
      filter={null}
      inputValue={name}
      items={list.query === name ? list.stocks.filter(free) : []}
      itemToStringLabel={(stock: InventoryModel.stockResult) => stock.name}
      onInputValueChange={(next) => {
        setName(next);
        load(next);
      }}
      onOpenChange={(open) => {
        if (open) {
          load(name);
        }
      }}
      onValueChange={(picked: InventoryModel.stockResult | null) => {
        if (picked) {
          onPick(linkedStock(picked));
          setName("");
        }
      }}
      value={null}
    >
      <ComboboxInput
        aria-label="Link an existing stock"
        className="w-64"
        placeholder="Link existing stock…"
      />
      <ComboboxContent className="flex flex-col">
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList
          className="min-h-0"
          onScroll={(e) => {
            const { clientHeight, scrollHeight, scrollTop } = e.currentTarget;
            if (
              list.more &&
              list.query === name &&
              !loading.current &&
              scrollHeight - scrollTop - clientHeight < 80
            ) {
              load(name, list);
            }
          }}
        >
          {(stock: InventoryModel.stockResult) => (
            <ComboboxItem key={stock.id} value={stock}>
              <span className="grid min-w-0">
                <span className="truncate">{stock.name}</span>
                <span className="text-muted-foreground truncate text-xs">
                  {stock.productName ?? "Shared"} ·{" "}
                  {formatStock(stock.quantity, stock.dimension)}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
        {loadable ? (
          <div className="shrink-0 border-t p-1">
            <Button
              className="w-full"
              onClick={() => !loading.current && load(name, list)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Load More Stocks
            </Button>
          </div>
        ) : null}
      </ComboboxContent>
    </Combobox>
  );
}

const STOCK_COLS =
  "grid grid-cols-[minmax(8rem,1fr)_8rem_9rem_9rem_2rem] items-center gap-x-4 gap-y-2";

function StockName({
  editable,
  invalid,
  name,
  onChange,
  path,
  stock,
}: {
  editable: boolean;
  invalid: boolean;
  name: string;
  onChange: (name: string) => void;
  path: string;
  stock: Stock;
}) {
  if (editable) {
    return (
      <Input
        aria-invalid={invalid}
        aria-label={`${name} name`}
        autoComplete="off"
        id={`${path}.name`}
        maxLength={100}
        name={`${path}.name`}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Lot, sachet…"
        value={stock.name}
      />
    );
  }
  const owner = stock.productName
    ? `Stock of ${stock.productName}`
    : "Shared stock";
  return (
    <span className="grid min-w-0 text-sm">
      <span className="truncate first-letter:uppercase">{stock.name}</span>
      {stock.owned ? null : (
        <span className="text-muted-foreground truncate text-xs">{owner}</span>
      )}
    </span>
  );
}

function StockAmounts({
  invalid,
  name,
  onChange,
  path,
  stock,
}: {
  invalid: Invalid;
  name: string;
  onChange: (patch: Partial<Stock>) => void;
  path: string;
  stock: Stock;
}) {
  if (!stock.owned) {
    return (
      <span className="text-muted-foreground col-span-2 text-sm tabular-nums">
        {formatStock(stock.quantity, stock.dimension)} in stock, managed{" "}
        {stock.productName ? "on its product" : "under Stocks"}
      </span>
    );
  }
  return (["quantity", "lowStockAt"] as const).map((key) => (
    <StockInput
      aria-invalid={invalid(stock[key])}
      dimension={stock.dimension}
      id={`${path}.${key}`}
      key={`${stock.dimension}:${key}`}
      label={`${name} ${key === "quantity" ? "in stock" : "low stock at"}`}
      onChange={(n) => onChange({ [key]: n })}
      value={stock[key]}
    />
  ));
}

function StockAction({
  name,
  onChange,
  onRemove,
  saved,
  stock,
}: {
  name: string;
  onChange: (patch: Partial<Stock>) => void;
  onRemove: () => void;
  saved?: Stock;
  stock: Stock;
}) {
  if (saved && stock.released) {
    return (
      <Button
        aria-label={`Keep ${name} on this product`}
        onClick={() => onChange({ ...saved, released: false })}
        size="icon-sm"
        title="Keep on this product"
        type="button"
        variant="ghost"
      >
        <Undo2Icon />
      </Button>
    );
  }
  if (saved?.owned && stock.owned) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`${name} actions`}
              size="icon-sm"
              title="Actions"
              type="button"
              variant="ghost"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            className={MENU_ITEM}
            onClick={() => onChange(releasedStock(saved))}
          >
            <PackageOpenIcon />
            Move to Shared Stocks
          </DropdownMenuItem>
          <DropdownMenuItem
            className={MENU_ITEM}
            onClick={onRemove}
            variant="destructive"
          >
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  const removal = stock.owned ? "Delete" : "Unlink";
  return (
    <Button
      aria-label={`${removal} ${name}`}
      onClick={onRemove}
      size="icon-sm"
      title={removal}
      type="button"
      variant="ghost"
    >
      {stock.owned ? <Trash2Icon /> : <XIcon />}
    </Button>
  );
}

function StockNote({ stock, unused }: { stock: Stock; unused: boolean }) {
  if (stock.released) {
    return (
      <p aria-live="polite" className="text-warning text-xs">
        Moves to Shared Stocks on save: its quantity is then managed under
        Stocks.
      </p>
    );
  }
  return unused ? (
    <p aria-live="polite" className="text-warning text-xs">
      No variant draws from it: it is {stock.owned ? "deleted" : "unlinked"} on
      save.
    </p>
  ) : null;
}

function StockRow({
  custom,
  index,
  invalid,
  onChange,
  onDimension,
  onRemove,
  saved,
  stock,
  unused,
}: {
  custom: boolean;
  index: number;
  invalid: Invalid;
  onChange: (patch: Partial<Stock>) => void;
  onDimension: (dimension: InventoryModel.stockDimension) => void;
  onRemove: () => void;
  saved?: Stock;
  stock: Stock;
  unused: boolean;
}) {
  const path = `stock.stocks[${index}]`;
  const name = stock.name || `Stock ${index + 1}`;
  const editable = custom && stock.owned;
  const flagged: Invalid = unused ? () => false : invalid;
  return (
    <div className="grid gap-1">
      <div className={STOCK_COLS}>
        <StockName
          editable={stock.owned}
          invalid={flagged(stock.name.trim().length, PER_UNIT)}
          name={name}
          onChange={(text) => onChange({ name: text, named: true })}
          path={path}
          stock={stock}
        />
        {editable ? (
          <DimensionMenu
            id={`${path}.dimension`}
            onChange={onDimension}
            value={stock.dimension}
          />
        ) : (
          <span className="text-muted-foreground text-sm">
            {custom ? label(stock.dimension) : ""}
          </span>
        )}
        <StockAmounts
          invalid={flagged}
          name={name}
          onChange={onChange}
          path={path}
          stock={stock}
        />
        {custom ? (
          <StockAction
            name={name}
            onChange={onChange}
            onRemove={onRemove}
            saved={saved}
            stock={stock}
          />
        ) : null}
      </div>
      {custom ? <StockNote stock={stock} unused={unused} /> : null}
    </div>
  );
}

function StockRows({
  custom,
  invalid,
  onChange,
  onDimension,
  onRemove,
  saved,
  unused,
  value,
}: {
  custom: boolean;
  invalid: Invalid;
  onChange: (key: string, patch: Partial<Stock>) => void;
  onDimension: (stock: Stock, dimension: InventoryModel.stockDimension) => void;
  onRemove: (key: string) => void;
  saved: Map<string, Stock>;
  unused: Set<string>;
  value: StockDraft;
}) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <div
        aria-label="Stocks"
        className="grid min-w-[40rem] gap-2"
        role="group"
      >
        <div className={`${STOCK_COLS} text-muted-foreground text-xs`}>
          <span>Stock</span>
          <span>{custom ? "Counted By" : ""}</span>
          <span>In Stock</span>
          <span>Low Stock At</span>
          <span className="sr-only">Actions</span>
        </div>
        {value.stocks.map((stock, i) => (
          <StockRow
            custom={custom}
            index={i}
            invalid={invalid}
            key={stock.key}
            onChange={(patch) => onChange(stock.key, patch)}
            onDimension={(dimension) => onDimension(stock, dimension)}
            onRemove={() => onRemove(stock.key)}
            saved={saved.get(stock.key)}
            stock={stock}
            unused={unused.has(stock.key)}
          />
        ))}
      </div>
    </div>
  );
}

function Stocks({
  attributes,
  invalid,
  onChange,
  product,
  productName,
  value,
}: {
  attributes: Attribute[];
  invalid: Invalid;
  onChange: (value: StockDraft) => void;
  product?: Product;
  productName: string;
  value: StockDraft;
}) {
  const custom = value.layout === "CUSTOM";
  const setStock = (key: string, patch: Partial<Stock>) =>
    onChange({
      ...value,
      stocks: value.stocks.map((stock) =>
        stock.key === key ? { ...stock, ...patch } : stock,
      ),
    });
  const replace = (stock: Stock, dimension: InventoryModel.stockDimension) => {
    const next = newStock({ name: stock.name, dimension });
    onChange({
      ...value,
      stocks: value.stocks.map((other) =>
        other.key === stock.key ? next : other,
      ),
      variants: value.variants.map((row) => ({
        ...row,
        links: row.links.map((link) =>
          link.stock === stock.key
            ? { stock: next.key, quantityPerUnit: Number.NaN }
            : link,
        ),
      })),
    });
  };
  const remove = (key: string) =>
    onChange({
      ...value,
      stocks: value.stocks.filter((stock) => stock.key !== key),
      variants: value.variants.map((row) => ({
        ...row,
        links: row.links.filter(({ stock }) => stock !== key),
      })),
    });
  const used = new Set(
    value.variants.flatMap(({ deleted, links }) =>
      deleted ? [] : links.map(({ stock }) => stock),
    ),
  );
  const poolIndex = Math.max(
    0,
    value.stocks.findIndex(({ key }) => used.has(key)),
  );
  const pool = value.stocks[poolIndex];
  if (value.layout === "SHARED") {
    return (
      <div className="grid gap-4 @md/field-group:grid-cols-2 @2xl/field-group:grid-cols-4">
        <Field>
          <FieldLabel htmlFor={`stock.stocks[${poolIndex}].name`}>
            Name
          </FieldLabel>
          <Input
            aria-invalid={invalid((pool?.name.trim() ?? "").length, PER_UNIT)}
            autoComplete="off"
            id={`stock.stocks[${poolIndex}].name`}
            maxLength={100}
            onChange={(e) =>
              setStock(pool?.key ?? "", { name: e.target.value, named: true })
            }
            value={pool?.name ?? ""}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="stock.dimension">Counted By</FieldLabel>
          <DimensionMenu
            id="stock.dimension"
            onChange={(dimension) =>
              onChange(
                switchDimension(
                  product,
                  value,
                  attributes,
                  productName,
                  dimension,
                ),
              )
            }
            value={value.dimension}
          />
        </Field>
        {(["quantity", "lowStockAt"] as const).map((key) => (
          <Field key={`${value.dimension}:${key}`}>
            <FieldLabel htmlFor={`stock.stocks[${poolIndex}].${key}`}>
              {key === "quantity" ? "In Stock" : "Low Stock At"}
            </FieldLabel>
            <StockInput
              aria-invalid={invalid(pool?.[key] ?? Number.NaN)}
              dimension={value.dimension}
              id={`stock.stocks[${poolIndex}].${key}`}
              label={key === "quantity" ? "In stock" : "Low stock at"}
              onChange={(n) => setStock(pool?.key ?? "", { [key]: n })}
              value={pool?.[key] ?? Number.NaN}
            />
          </Field>
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-4">
      {custom ? null : (
        <Field className="sm:max-w-48">
          <FieldLabel htmlFor="stock.dimension">Counted By</FieldLabel>
          <DimensionMenu
            id="stock.dimension"
            onChange={(dimension) =>
              onChange(
                switchDimension(
                  product,
                  value,
                  attributes,
                  productName,
                  dimension,
                ),
              )
            }
            value={value.dimension}
          />
        </Field>
      )}
      {value.stocks.length ? (
        <StockRows
          custom={custom}
          invalid={invalid}
          onChange={setStock}
          onDimension={replace}
          onRemove={remove}
          saved={
            new Map(
              stockDraftOf(product).stocks.map((stock) => [stock.key, stock]),
            )
          }
          unused={
            new Set(
              value.stocks.flatMap(({ key }) => (used.has(key) ? [] : [key])),
            )
          }
          value={value}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {custom
            ? "No stock yet: add one, or link one that exists."
            : "Pick the value of each variant below: each value gets its stock."}
        </p>
      )}
      {custom ? (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              onChange({ ...value, stocks: [...value.stocks, newStock()] })
            }
            size="sm"
            type="button"
            variant="outline"
          >
            <PlusIcon data-icon="inline-start" />
            Add Stock
          </Button>
          <ExistingStocks
            onPick={(stock) =>
              onChange({ ...value, stocks: [...value.stocks, stock] })
            }
            ownerId={product?.id}
            taken={new Set(value.stocks.flatMap(({ id }) => id ?? []))}
          />
        </div>
      ) : null}
    </div>
  );
}

const HEADS = {
  VARIANT: ["In Stock", "Low Stock At"],
  SHARED: ["Per Sale", "Available"],
  ATTRIBUTE: ["Per Sale", "Available"],
  CUSTOM: ["Per Sale", "Draws From"],
} as const satisfies Record<Layout, readonly [string, string]>;

export function ProductVariants({
  category,
  onChange: onDraft,
  product,
  productName,
  showErrors,
  value,
}: {
  category: Product["category"];
  onChange: (value: StockDraft) => void;
  product?: Product;
  productName: string;
  showErrors: boolean;
  value: StockDraft;
}) {
  const { attributes } = category;
  const onChange = (next: StockDraft) =>
    onDraft(settle(next, attributes, productName));
  const replaced = replacedText(product, value);
  const byId = new Map(
    product?.variants.map((variant) => [variant.id, variant]),
  );
  const categoryChanged =
    product !== undefined && category.id !== product.categoryId;
  const invalid = (n: number, schema: TSchema = AMOUNT) =>
    showErrors && !Value.Check(schema, n);
  const setRow = (index: number, patch: Partial<Row>) =>
    onChange({
      ...value,
      variants: value.variants.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  const toggleRow = (index: number) => {
    const row = value.variants[index];
    if (row?.id) {
      setRow(index, { deleted: !row.deleted });
      return;
    }
    onChange({
      ...value,
      variants: value.variants.filter((_, i) => i !== index),
    });
  };
  const active = value.variants.filter((row) => !row.deleted);
  const { duplicates, relabels, repick, shape, unpicked, varyBy } =
    useVariantShape(category, onChange, value, product);

  const full =
    active.length >= shape.reduce((n, { values }) => n * values.length, 1);
  const cols =
    "grid grid-cols-[minmax(10rem,1fr)_7rem_9rem_13rem_2rem] items-start gap-x-4 gap-y-2 [&>*]:min-h-8 [&>span]:flex [&>span]:items-center";
  const [third, fourth] = HEADS[value.layout];

  return (
    <FieldGroup>
      {replaced ? (
        <p
          aria-live="polite"
          className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-sm text-pretty"
        >
          Saving deletes {replaced}; the variants draw from the stocks below
          instead. It is refused while pending orders reserve a deleted stock.
        </p>
      ) : null}

      {value.layout === "VARIANT" ? null : (
        <Stocks
          attributes={attributes}
          invalid={invalid}
          onChange={onChange}
          product={product}
          productName={productName}
          value={value}
        />
      )}

      <VariantAttributes
        attributes={attributes}
        onChange={varyBy}
        relabels={relabels}
        shape={shape}
      />

      <div className="-mx-2 overflow-x-auto px-2">
        <div
          aria-label="Variants"
          className="grid min-w-[45rem] gap-2"
          role="group"
        >
          <div className={`${cols} text-muted-foreground text-xs`}>
            <span>Variant</span>
            <span>Price (€)</span>
            <span>{third}</span>
            <span
              className={
                fourth === "Available" ? "justify-end text-right" : undefined
              }
            >
              {fourth}
            </span>
            <span className="sr-only">Actions</span>
          </div>
          {value.variants.map((row, i) => (
            <VariantRow
              addProduct={(name) => (
                <AddProduct
                  name={name}
                  onPick={(component, variant) =>
                    setRow(i, {
                      components: withComponent(row, component, variant),
                    })
                  }
                  ownerId={product?.id}
                />
              )}
              attributes={shape}
              cols={cols}
              index={i}
              invalid={invalid}
              key={row.id ?? row.key}
              layout={value.layout}
              onChange={(patch) => setRow(i, patch)}
              onStock={(key, patch) =>
                onChange({
                  ...value,
                  stocks: value.stocks.map((stock) =>
                    stock.key === key ? { ...stock, ...patch } : stock,
                  ),
                })
              }
              onToggle={() => toggleRow(i)}
              pick={!row.id || (repick && !row.deleted)}
              productName={productName}
              row={row}
              saved={row.id ? byId.get(row.id) : undefined}
              showErrors={showErrors}
              stocks={value.stocks}
              taken={active
                .filter((other) => other !== row)
                .map(({ attributeValueIds }) => attributeValueIds)}
            />
          ))}
        </div>
      </div>
      <MissingValues
        count={unpicked}
        duplicates={duplicates}
        rows={active.length}
        shape={shape}
        showErrors={showErrors}
      />
      {showErrors && incomplete(value) ? (
        <p className="text-destructive text-sm" role="alert">
          Fill in the highlighted fields to save: every variant needs a price,
          every stock a name and an amount, every amount per sale is at least 1,
          in whole base units (pieces, mg, ml, mm, mm²), none negative, and
          every quantity a pack holds is a whole number from 1 to{" "}
          {formatCount(ProductModel.MAX_COMPONENT_QUANTITY)}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {full ? (
          <span className="text-muted-foreground text-sm">
            {fullText(category, shape, active.length)}
          </span>
        ) : (
          <Button
            onClick={() =>
              onChange({ ...value, variants: [...value.variants, newRow()] })
            }
            size="sm"
            type="button"
            variant="outline"
          >
            <PlusIcon data-icon="inline-start" />
            Add Variant
          </Button>
        )}
        {categoryChanged ? (
          <span className="text-muted-foreground text-sm">
            Each variant needs a distinct combination of values from{" "}
            {category.name}.
          </span>
        ) : null}
      </div>
    </FieldGroup>
  );
}
