import * as InventoryModel from "@rechop/server/modules/inventories/model";
import { uuid } from "@rechop/server/modules/shared";
import { Button } from "@rechop/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import { Field, FieldGroup, FieldLabel } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SelectField,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@rechop/ui/components/popover";
import { Skeleton } from "@rechop/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useInfiniteQuery, useQuery } from "@teyik0/furin/client";
import { Link, useNavigate } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  DropletIcon,
  HashIcon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  RulerIcon,
  SlidersHorizontalIcon,
  SquareDashedIcon,
  WeightIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import type { QueryState, SortOption } from "../../../../components/filters";
import {
  ColumnHeader,
  FilterGroup,
  MenuCount,
  SearchInput,
  useQueryState,
} from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { Stats } from "../../../../components/stats";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatStock,
  label,
  stockAlert,
} from "../../../../lib/format";
import { DIMENSIONS, StockInput } from "../../products/components/stock";

type Stock = InventoryModel.inventoryResult;

export const stocksQuery = t.Object(
  {
    ...t.Omit(InventoryModel.getQuery, ["skip", "take"]).properties,
    usedBy: t.Optional(uuid),
  },
  { additionalProperties: false },
);
export type StocksQuery = UnwrapSchema<typeof stocksQuery>;

export const filtersOf = ({
  locationId,
  name,
  owner,
  sale,
  state,
}: StocksQuery) => ({
  locationId,
  name,
  owner,
  sale,
  state,
});

export const listQuery = (query: StocksQuery) => ({
  ...filtersOf(query),
  sortBy: query.sortBy,
});

const PAGE_SIZE = 50;

export const pageQuery = (query: StocksQuery, index = 0) => ({
  ...listQuery(query),
  skip: index * PAGE_SIZE,
  take: PAGE_SIZE,
});

const stockBody = t.Object({
  ...t.Required(t.Omit(InventoryModel.postBody, ["locationId"])).properties,
  locationId: t.String(),
});
const moved = t.Object({
  amount: t.Integer({ minimum: 1, maximum: InventoryModel.MAX_STOCK }),
});
const counted = t.Object({ amount: InventoryModel.stockAmount });

const STATE = {
  out: {
    label: "Out",
    text: "text-destructive",
    bar: "[&::-moz-meter-bar]:bg-destructive [&::-webkit-meter-optimum-value]:bg-destructive",
    edge: "before:bg-destructive",
  },
  low: {
    label: "Low",
    text: "text-warning",
    bar: "[&::-moz-meter-bar]:bg-warning [&::-webkit-meter-optimum-value]:bg-warning",
    edge: "before:bg-warning",
  },
  in: {
    label: "",
    text: "",
    bar: "[&::-moz-meter-bar]:bg-success [&::-webkit-meter-optimum-value]:bg-success",
    edge: "before:bg-transparent",
  },
} as const;

const DIMENSION_ICONS = {
  COUNT: HashIcon,
  MASS: WeightIcon,
  VOLUME: DropletIcon,
  LENGTH: RulerIcon,
  AREA: SquareDashedIcon,
} satisfies Record<InventoryModel.stockDimension, LucideIcon>;

const MOVES = {
  receive: {
    label: "Receive",
    field: "Quantity Received",
    done: "Delivery received.",
    sign: 1,
  },
  count: {
    label: "Count",
    field: "Quantity on the Shelf",
    done: "Count saved.",
    sign: 0,
  },
  writeOff: {
    label: "Write Off",
    field: "Quantity Lost",
    done: "Write-off saved.",
    sign: -1,
  },
} as const;
type Move = keyof typeof MOVES;

export function StockDialog({
  locationId,
  stock,
  trigger,
}: {
  locationId?: string;
  stock?: Stock;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <StockForm
          onDone={() => setOpen(false)}
          startAt={locationId}
          stock={stock}
        />
      </DialogContent>
    </Dialog>
  );
}

function StockForm({
  startAt,
  onDone,
  stock,
}: {
  startAt: string | undefined;
  onDone: () => void;
  stock?: Stock;
}) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const picked = locations.find(({ id }) => id === startAt) ?? locations[0];
  const form = useAppForm({
    defaultValues: {
      name: stock?.name ?? "",
      dimension: stock?.dimension ?? "COUNT",
      quantity: stock?.quantity ?? Number.NaN,
      lowStockAt: stock?.lowStockAt ?? 0,
      locationId: picked?.id ?? "",
    },
    validators: { onSubmit: standardSchema(stockBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      if (!stock) {
        const { locationId, ...created } = value;
        const { error } = await api.inventories.post({
          ...created,
          ...(locationId && { locationId }),
        });
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success("Stock created.");
        onDone();
        return;
      }
      const changed = {
        ...(value.name !== stock.name && { name: value.name }),
        ...(value.lowStockAt !== stock.lowStockAt && {
          lowStockAt: value.lowStockAt,
        }),
      };
      if (!Object.keys(changed).length) {
        onDone();
        return;
      }
      const { error } = await api.inventories({ id: stock.id }).patch(changed);
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success("Stock saved.");
      onDone();
    },
  });

  return (
    <form action={submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle className="first-letter:uppercase">
          {stock ? stock.name : "New Shared Stock"}
        </DialogTitle>
        <DialogDescription>
          {stock?.productName
            ? `A stock of ${stock.productName}: its variants and amounts per sale are set from the product.`
            : "A stock no product owns, like sachets or jars: link it to the variants that use it from their product, under Custom stock."}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              autoComplete="off"
              label="Name"
              placeholder="Sachet 50 g…"
            />
          )}
        </form.AppField>
        {stock ? null : (
          <form.AppField
            listeners={{
              onChange: () => {
                form.setFieldValue("quantity", Number.NaN);
                form.setFieldValue("lowStockAt", 0);
              },
            }}
            name="dimension"
          >
            {() => (
              <SelectField
                description="What the stock counts. It cannot change afterwards."
                items={DIMENSIONS.map((dimension) => ({
                  label: label(dimension),
                  value: dimension,
                }))}
                label="Counted By"
              />
            )}
          </form.AppField>
        )}
        {stock || locations.length < 2 ? null : (
          <form.AppField name="locationId">
            {() => (
              <SelectField
                description="Where the quantity in stock is now."
                items={locations.map((location) => ({
                  label: location.name,
                  value: location.id,
                }))}
                label="Location"
              />
            )}
          </form.AppField>
        )}
        <form.Subscribe selector={(state) => state.values.dimension}>
          {(dimension) => (
            <div className="grid grid-cols-2 gap-4">
              {(stock
                ? (["lowStockAt"] as const)
                : (["quantity", "lowStockAt"] as const)
              ).map((key) => (
                <form.Field key={`${dimension}:${key}`} name={key}>
                  {(field) => (
                    <Field>
                      <FieldLabel htmlFor={field.name}>
                        {key === "quantity" ? "In Stock" : "Low Stock At"}
                      </FieldLabel>
                      <StockInput
                        aria-invalid={!field.state.meta.isValid}
                        dimension={dimension}
                        id={field.name}
                        label={key === "quantity" ? "In stock" : "Low stock at"}
                        name={field.name}
                        onChange={field.handleChange}
                        value={field.state.value}
                      />
                    </Field>
                  )}
                </form.Field>
              ))}
            </div>
          )}
        </form.Subscribe>
      </FieldGroup>
      <DialogFooter>
        {stock && !stock.productId ? (
          <ConfirmDelete
            className="sm:mr-auto"
            description="It is refused while a variant draws from it or a pending order reserves it. This cannot be undone."
            kind="Stock"
            name={stock.name}
            onConfirm={async () => {
              const { error } = await api
                .inventories({ id: stock.id })
                .delete();
              if (error) {
                toastProblem(error.value);
                return;
              }
              toast.success("Stock deleted.");
              onDone();
            }}
          />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>{stock ? "Save Stock" : "Create Stock"}</SubmitButton>
      </DialogFooter>
    </form>
  );
}

export function Restock({
  locationId,
  stock,
}: {
  locationId?: string;
  stock: Stock;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-label={`Adjust ${stock.name}`}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <SlidersHorizontalIcon data-icon="inline-start" />
        <span className="hidden sm:inline">Adjust</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3 p-3">
        <RestockAt
          onDone={() => setOpen(false)}
          startAt={locationId}
          stock={stock}
        />
      </PopoverContent>
    </Popover>
  );
}

function RestockAt({
  startAt,
  onDone,
  stock,
}: {
  startAt: string | undefined;
  onDone: () => void;
  stock: Stock;
}) {
  const { data: locations, error } = useQuery(api.locations.get.live());
  if (error) {
    return <RestockProblem problem={error.value} />;
  }
  if (!locations) {
    return <RestockLoading />;
  }
  return locations.length > 1 ? (
    <LocatedRestock onDone={onDone} startAt={startAt} stock={stock} />
  ) : (
    <RestockForm onDone={onDone} stock={stock} />
  );
}

function RestockProblem({
  problem,
}: {
  problem: { detail?: string; title: string };
}) {
  return (
    <p className="text-destructive text-sm">
      {problem.detail ?? problem.title}
    </p>
  );
}

function RestockLoading() {
  return (
    <div aria-busy="true" className="grid gap-3">
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-8" />
      <Skeleton className="h-14" />
      <Skeleton className="h-14" />
    </div>
  );
}

function LocatedRestock({
  startAt,
  onDone,
  stock,
}: {
  startAt: string | undefined;
  onDone: () => void;
  stock: Stock;
}) {
  const { data: levels, error } = useQuery(
    api.inventories({ id: stock.id }).levels.get.live(),
  );
  if (error) {
    return <RestockProblem problem={error.value} />;
  }
  if (!levels) {
    return <RestockLoading />;
  }
  return (
    <RestockForm
      levels={levels}
      onDone={onDone}
      startAt={startAt}
      stock={stock}
    />
  );
}

function RestockForm({
  startAt,
  levels,
  onDone,
  stock,
}: {
  startAt?: string;
  levels?: InventoryModel.stockLevel[];
  onDone: () => void;
  stock: Stock;
}) {
  const [move, setMove] = useState<Move>("receive");
  const { sign } = MOVES[move];
  const picked =
    levels?.find((level) => level.locationId === startAt) ?? levels?.[0];
  const form = useAppForm({
    defaultValues: {
      amount: Number.NaN,
      locationId: picked?.locationId ?? "",
    },
    validators: { onSubmit: standardSchema(sign ? moved : counted) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { amount, locationId } }) => {
      const at = levels ? { locationId } : {};
      const { error } = await api
        .inventories({ id: stock.id })
        .patch(
          sign ? { adjust: sign * amount, ...at } : { count: amount, ...at },
        );
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(MOVES[move].done);
      onDone();
    },
  });

  return (
    <form action={submitOnce(form)} className="grid gap-3" noValidate>
      <PopoverHeader>
        <PopoverTitle className="first-letter:uppercase">
          {stock.name}
        </PopoverTitle>
      </PopoverHeader>
      <ToggleGroup
        aria-label="Movement"
        className="bg-muted grid w-full grid-cols-3 p-0.5"
        onValueChange={([next]) => {
          if (next) {
            setMove(next as Move);
          }
        }}
        spacing={0.5}
        value={[move]}
      >
        {Object.entries(MOVES).map(([key, { label: text }]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={key}
            value={key}
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {levels ? (
        <form.AppField name="locationId">
          {() => (
            <SelectField
              items={levels.map((level) => ({
                label: level.locationName,
                value: level.locationId,
              }))}
              label="Location"
            />
          )}
        </form.AppField>
      ) : null}
      <form.Field name="amount">
        {(field) => (
          <Field>
            <FieldLabel htmlFor={field.name}>{MOVES[move].field}</FieldLabel>
            <StockInput
              aria-invalid={!field.state.meta.isValid}
              dimension={stock.dimension}
              id={field.name}
              label={MOVES[move].field}
              name={field.name}
              onChange={field.handleChange}
              value={field.state.value}
            />
          </Field>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values}>
        {({ amount, locationId }) => {
          const held =
            levels?.find((level) => level.locationId === locationId) ?? stock;
          const next = sign
            ? held.quantity + sign * (amount || 0)
            : (amount || 0) - held.reserved;
          return (
            <>
              {sign ? (
                <p
                  aria-live="polite"
                  className="bg-muted flex items-center justify-between gap-2 rounded-md px-2.5 py-2 tabular-nums"
                >
                  <span className="text-muted-foreground">
                    {formatStock(held.quantity, stock.dimension)}
                  </span>
                  <ArrowRightIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-3.5"
                  />
                  <span
                    className={`font-semibold ${next < 0 ? "text-destructive" : ""}`}
                  >
                    {next < 0
                      ? "Not enough stock"
                      : formatStock(next, stock.dimension)}
                  </span>
                </p>
              ) : (
                <div
                  aria-live="polite"
                  className="bg-muted grid gap-1 rounded-md px-2.5 py-2 tabular-nums"
                >
                  <p className="text-muted-foreground flex justify-between gap-2 text-xs">
                    Reserved by orders to ship
                    <span>{formatStock(held.reserved, stock.dimension)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {formatStock(held.quantity, stock.dimension)}
                    </span>
                    <ArrowRightIcon
                      aria-hidden="true"
                      className="text-muted-foreground size-3.5"
                    />
                    <span
                      className={`font-semibold ${next < 0 ? "text-destructive" : ""}`}
                    >
                      {next < 0
                        ? "Below what orders reserve"
                        : `${formatStock(next, stock.dimension)} available`}
                    </span>
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  onClick={onDone}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Cancel
                </Button>
                <SubmitButton disabled={next < 0} size="sm">
                  {MOVES[move].label}
                </SubmitButton>
              </div>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

function Reserved({ located, stock }: { located: boolean; stock: Stock }) {
  const text = `· ${formatStock(stock.reserved, stock.dimension)} reserved`;
  return located ? (
    <span className="text-muted-foreground text-xs font-normal">{text}</span>
  ) : (
    <Link
      className="text-muted-foreground hover:text-foreground text-xs font-normal underline-offset-2 hover:underline"
      search={{
        inventoryId: stock.id,
        status: ["PENDING", "PAID"],
        shipping: ["PENDING"],
      }}
      to="/orders"
    >
      {text}
    </Link>
  );
}

function StockLevel({ located, stock }: { located: boolean; stock: Stock }) {
  const state = STATE[stock.state];
  const max = stock.lowStockAt * 4 || stock.quantity || 1;
  const quantity = formatStock(stock.quantity, stock.dimension);
  const { blocked, note } = stockAlert(stock);
  return (
    <div className="grid min-w-40 gap-1.5">
      <div className="flex items-baseline justify-between gap-2 tabular-nums">
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${state.text}`}
        >
          {state.label ? (
            <span className="rounded bg-current/12 px-1.5 text-[11px] leading-5 uppercase">
              {state.label}
            </span>
          ) : null}
          {quantity}
          {stock.reserved ? <Reserved located={located} stock={stock} /> : null}
        </span>
        {note ? (
          <span
            className={`text-xs ${blocked ? "text-warning" : "text-muted-foreground"}`}
          >
            {note}
          </span>
        ) : null}
      </div>
      <div className="relative">
        <meter
          aria-label={`${stock.name} level`}
          aria-valuetext={quantity}
          className={`bg-muted [&::-webkit-meter-bar]:bg-muted block h-1.5 w-full appearance-none overflow-hidden rounded-full [&::-moz-meter-bar]:rounded-full [&::-moz-meter-bar]:bg-none [&::-webkit-meter-bar]:h-1.5 [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-none [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-none ${state.bar}`}
          max={max}
          min={0}
          value={Math.min(stock.quantity, max)}
        >
          {quantity}
        </meter>
        {stock.lowStockAt ? (
          <span className="bg-foreground/35 absolute -inset-y-1 left-1/4 w-0.5 rounded" />
        ) : null}
      </div>
    </div>
  );
}

function UsedBy({ query, stock }: { query: StocksQuery; stock: Stock }) {
  const { products, variants } = stock.usedBy;
  const detail = `${formatCount(variants)} ${variants === 1 ? "variant" : "variants"}${stock.selling ? "" : " · not selling"}`;
  if (stock.productSlug && products === 1) {
    return (
      <Link
        className="hover:bg-muted -mx-2 grid rounded-md px-2 py-1"
        params={{ slug: stock.productSlug }}
        to="/products/:slug"
      >
        <span className="truncate first-letter:uppercase">
          {stock.productName}
        </span>
        <span className="text-muted-foreground text-xs">{detail}</span>
      </Link>
    );
  }
  if (!variants) {
    return (
      <div className="grid">
        <span className="text-warning">Unused</span>
        <span className="text-muted-foreground truncate text-xs first-letter:uppercase">
          {stock.productName ?? "Shared"}
        </span>
      </div>
    );
  }
  const others = products - 1;
  return (
    <Link
      aria-current={query.usedBy === stock.id ? "true" : undefined}
      className="hover:bg-muted aria-[current]:bg-muted aria-[current]:ring-border -mx-2 grid rounded-md px-2 py-1 aria-[current]:ring-1"
      search={{ ...query, usedBy: stock.id }}
      to="/stocks"
    >
      <span className="truncate font-medium tabular-nums first-letter:uppercase">
        {stock.productName ??
          `${formatCount(products)} ${products === 1 ? "product" : "products"}`}
      </span>
      <span className="text-muted-foreground text-xs">
        {stock.productId
          ? `+${formatCount(others)} other ${others === 1 ? "product" : "products"} · ${detail}`
          : `Shared · ${detail}`}
      </span>
    </Link>
  );
}

const STATES = [
  ["all", "All", "text-muted-foreground"],
  ["out", "Out", "text-destructive"],
  ["low", "Low", "text-warning"],
] as const;

function Overview({ facets }: { facets: InventoryModel.facets }) {
  const { all, out, low } = facets.state;
  const { restock } = facets;
  return (
    <Stats
      items={[
        {
          label: "Stocks",
          value: formatCount(all),
          hint: `${formatCount(all - out - low)} in stock`,
        },
        {
          label: "Need Restock",
          value: formatCount(restock.out + restock.low),
          hint: `${formatCount(restock.out)} out · selling only`,
          tone: restock.out ? "destructive" : undefined,
        },
        {
          label: "Reserved Stocks",
          value: formatCount(facets.reserved),
          hint: `${formatCount(facets.openOrders)} open ${facets.openOrders === 1 ? "order" : "orders"}`,
        },
        {
          label: "Unused",
          value: formatCount(facets.unused),
          hint: "shared, drawn by none",
        },
      ]}
    />
  );
}

type StockSort = SortOption<NonNullable<StocksQuery["sortBy"]>>;
const NAME_SORTS: StockSort[] = [["name", "asc", "A → Z"]];
const LEVEL_SORTS: StockSort[] = [["level", "asc", "Lowest First"]];

const ownersOf = (facets: InventoryModel.facets) =>
  [
    ["all", "All", facets.owner.shared + facets.owner.product],
    ["shared", "Shared", facets.owner.shared],
    ["product", "Products", facets.owner.product],
  ] as const;

const salesOf = (facets: InventoryModel.facets) =>
  [
    ["all", "All", facets.sale.selling + facets.sale.idle],
    ["selling", "Selling", facets.sale.selling],
    ["idle", "Not selling", facets.sale.idle],
  ] as const;

const saleOf = (value: string) =>
  value === "selling" || value === "idle" ? value : undefined;

const stateOf = (value: string) =>
  value === "out" || value === "low" ? value : undefined;

const ownerOf = (value: string) =>
  value === "shared" || value === "product" ? value : undefined;

interface StocksState {
  facets: InventoryModel.facets;
  state: QueryState<StocksQuery>;
}

function LevelFilter({ facets, state: [current, update] }: StocksState) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value: string) => update({ state: stateOf(value) })}
        value={current.state ?? "all"}
      >
        {STATES.map(([value, text]) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={value}
            value={value}
          >
            {text}
            <MenuCount value={facets.state[value]} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

function OwnerFilter({ facets, state: [current, update] }: StocksState) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value: string) => update({ owner: ownerOf(value) })}
        value={current.owner ?? "all"}
      >
        {ownersOf(facets).map(([value, text, count]) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={value}
            value={value}
          >
            {text}
            <MenuCount value={count} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

function LocationFilter({
  state: [current, update],
}: Pick<StocksState, "state">) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  if (locations.length < 2 && !current.locationId) {
    return null;
  }
  const picked = locations.find(({ id }) => id === current.locationId);
  const text = current.locationId ? "Deleted Location" : "All Locations";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`Location: ${picked?.name ?? text}`}
            className="max-w-56"
            variant="outline"
          />
        }
      >
        <MapPinIcon data-icon="inline-start" />
        <span className="truncate">{picked?.name ?? text}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CONTENT}>
        <FilterGroup>
          <DropdownMenuRadioGroup
            onValueChange={(value: string) =>
              update({ locationId: value === "all" ? undefined : value })
            }
            value={current.locationId ?? "all"}
          >
            <DropdownMenuRadioItem className={MENU_ITEM} value="all">
              All Locations
            </DropdownMenuRadioItem>
            {locations.map(({ id, name }) => (
              <DropdownMenuRadioItem className={MENU_ITEM} key={id} value={id}>
                <span className="truncate">{name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </FilterGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EmptyText({
  listed: { locationId, name, owner, sale, state },
}: {
  listed: ReturnType<typeof listQuery>;
}) {
  const { data: locations } = useQuery(api.locations.get.live());
  if (locationId && locations?.every(({ id }) => id !== locationId)) {
    return "This location no longer exists. Pick another one, or show all locations.";
  }
  if (name || state || owner || sale) {
    return "Try another search, or clear the filters.";
  }
  return locationId
    ? "This location holds no stock. Show all locations to receive or transfer some into it."
    : "Stocks appear here once a product has variants, or when you create a shared one.";
}

function Toolbar({ facets, state: [current, update] }: StocksState) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchInput
        aria-label="Search stocks"
        className="sm:w-64"
        maxLength={100}
        name="search"
        onSearch={(name) => update({ name })}
        placeholder="Search stocks…"
        value={current.name}
      />
      <LocationFilter state={[current, update]} />
      <ToggleGroup
        aria-label="Level"
        className="bg-muted p-0.5"
        onValueChange={([value]) => {
          if (value) {
            update({ state: stateOf(value) });
          }
        }}
        spacing={0.5}
        value={[current.state ?? "all"]}
      >
        {STATES.map(([value, text, tone]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={value}
            value={value}
          >
            {text}
            <span className={`text-xs tabular-nums ${tone}`}>
              {formatCount(facets.state[value])}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        aria-label="Owner"
        className="bg-muted p-0.5"
        onValueChange={([value]) => {
          if (value) {
            update({ owner: ownerOf(value) });
          }
        }}
        spacing={0.5}
        value={[current.owner ?? "all"]}
      >
        {ownersOf(facets).map(([value, text, count]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={value}
            value={value}
          >
            {text}
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatCount(count)}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        aria-label="Sale"
        className="bg-muted p-0.5"
        onValueChange={([value]) => {
          if (value) {
            update({ sale: saleOf(value) });
          }
        }}
        spacing={0.5}
        value={[current.sale ?? "all"]}
      >
        {salesOf(facets).map(([value, text, count]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={value}
            value={value}
          >
            {text}
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatCount(count)}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <StockDialog
        locationId={current.locationId}
        trigger={
          <Button className="sm:ml-auto" size="sm" type="button">
            <PlusIcon data-icon="inline-start" />
            New Shared Stock
          </Button>
        }
      />
    </div>
  );
}

export function StocksTable({
  facets,
  listed,
  query,
}: {
  facets: InventoryModel.facets;
  listed: ReturnType<typeof listQuery>;
  query: StocksQuery;
}) {
  const { pages, fetchNext, hasNext, isFetching, error } = useInfiniteQuery(
    (index) => api.inventories.get.live({ query: pageQuery(listed, index) }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const stocks = pages.flat();

  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/stocks", search, replace: true }),
  );
  const [current, update] = state;
  const sorting = {
    sortBy: current.sortBy ?? "name",
    sortDir: "asc",
    onSort: ({ sortBy }: Pick<StocksQuery, "sortBy">) => update({ sortBy }),
  } as const;
  return (
    <>
      <Overview facets={facets} />
      <Toolbar facets={facets} state={state} />
      {stocks.length ? (
        <div className="grid gap-3">
          <div className="bg-card ring-foreground/10 overflow-hidden rounded-xl ring-1">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">
                    <ColumnHeader
                      {...sorting}
                      sorts={NAME_SORTS}
                      title="Stock"
                    />
                  </TableHead>
                  <TableHead className="hidden md:table-cell">
                    <ColumnHeader
                      filtered={Boolean(current.owner)}
                      title="Used By"
                    >
                      <OwnerFilter facets={facets} state={state} />
                    </ColumnHeader>
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    <ColumnHeader
                      filtered={Boolean(current.state)}
                      {...sorting}
                      sorts={LEVEL_SORTS}
                      title="Level"
                    >
                      <LevelFilter facets={facets} state={state} />
                    </ColumnHeader>
                  </TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stocks.map((stock) => {
                  const Icon = DIMENSION_ICONS[stock.dimension];
                  return (
                    <TableRow key={stock.id}>
                      <TableCell
                        className={`relative pl-4 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-r ${STATE[stock.state].edge}`}
                      >
                        <div className="flex items-center gap-3">
                          {stock.productImg ? (
                            <img
                              alt=""
                              className="hidden size-8 shrink-0 rounded-lg object-cover sm:block"
                              height={32}
                              loading="lazy"
                              src={stock.productImg}
                              width={32}
                            />
                          ) : (
                            <span className="bg-muted text-muted-foreground hidden size-8 shrink-0 place-items-center rounded-lg sm:grid">
                              <Icon aria-hidden="true" className="size-4" />
                            </span>
                          )}
                          <div className="grid min-w-0">
                            <Link
                              className="truncate font-medium underline-offset-4 first-letter:uppercase hover:underline"
                              search={{ ...current, usedBy: stock.id }}
                              to="/stocks"
                            >
                              {stock.name}
                            </Link>
                            <span className="text-muted-foreground text-xs">
                              {label(stock.dimension)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 sm:hidden">
                          <StockLevel
                            located={Boolean(current.locationId)}
                            stock={stock}
                          />
                        </div>
                        <div className="mt-2 md:hidden">
                          <UsedBy query={current} stock={stock} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-56 md:table-cell">
                        <UsedBy query={current} stock={stock} />
                      </TableCell>
                      <TableCell className="hidden w-2/5 sm:table-cell">
                        <StockLevel
                          located={Boolean(current.locationId)}
                          stock={stock}
                        />
                      </TableCell>
                      <TableCell className="pr-4">
                        <div className="flex justify-end gap-1">
                          <Restock
                            locationId={current.locationId}
                            stock={stock}
                          />
                          <StockDialog
                            stock={stock}
                            trigger={
                              <Button
                                aria-label={`Edit ${stock.name}`}
                                size="icon-sm"
                                title="Edit"
                                type="button"
                                variant="ghost"
                              >
                                <PencilIcon />
                              </Button>
                            }
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <LoadMore
            error={error}
            fetchNext={fetchNext}
            hasNext={hasNext}
            isFetching={isFetching}
            loaded={stocks.length}
            total={facets.state[listed.state ?? "all"]}
          />
        </div>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No stocks found</EmptyTitle>
            <EmptyDescription>
              <EmptyText listed={listed} />
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}
