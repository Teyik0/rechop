import * as InventoryModel from "@spice-world/server/modules/inventories/model";
import * as ProductModel from "@spice-world/server/modules/products/model";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@spice-world/ui/components/dialog";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@spice-world/ui/components/empty";
import {
  Field,
  FieldGroup,
  FieldLabel,
} from "@spice-world/ui/components/field";
import {
  focusFirstError,
  SelectField,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@spice-world/ui/components/form";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@spice-world/ui/components/popover";
import { Spinner } from "@spice-world/ui/components/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { standardSchema } from "@spice-world/ui/lib/schema";
import { useInfiniteQuery, useQuery } from "@teyik0/furin/client";
import { Link, useNavigate } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  DropletIcon,
  HashIcon,
  PencilIcon,
  PlusIcon,
  RulerIcon,
  SlidersHorizontalIcon,
  SquareDashedIcon,
  WeightIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import type { QueryState } from "../../../../components/filters";
import {
  ColumnHeader,
  FilterGroup,
  MenuCount,
  SearchInput,
  useQueryState,
} from "../../../../components/filters";
import { Stats } from "../../../../components/stats";
import { api } from "../../../../lib/api";
import { formatCount, formatStock, label } from "../../../../lib/format";
import { DIMENSIONS, StockInput } from "../../products/components/stock";

type Stock = InventoryModel.inventoryResult;

export const stocksQuery = t.Omit(InventoryModel.getQuery, ["skip", "take"], {
  additionalProperties: false,
});
type StocksQuery = UnwrapSchema<typeof stocksQuery>;

const PAGE_SIZE = 50;

export const pageQuery = (query: StocksQuery, index = 0) => ({
  ...query,
  skip: index * PAGE_SIZE,
  take: PAGE_SIZE,
});

const stockBody = t.Required(InventoryModel.postBody);
const moved = t.Object({
  amount: t.Integer({ minimum: 1, maximum: ProductModel.MAX_STOCK }),
});
const counted = t.Object({ amount: ProductModel.stockAmount });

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
} satisfies Record<ProductModel.stockDimension, LucideIcon>;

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

function StockDialog({
  stock,
  trigger,
}: {
  stock?: Stock;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <StockForm onDone={() => setOpen(false)} stock={stock} />
      </DialogContent>
    </Dialog>
  );
}

function StockForm({ onDone, stock }: { onDone: () => void; stock?: Stock }) {
  const form = useAppForm({
    defaultValues: {
      name: stock?.name ?? "",
      dimension: stock?.dimension ?? "COUNT",
      quantity: stock?.quantity ?? Number.NaN,
      lowStockAt: stock?.lowStockAt ?? 0,
    },
    validators: { onSubmit: standardSchema(stockBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      if (!stock) {
        const { error } = await api.inventories.post(value);
        if (error) {
          toast.error(error.value.detail ?? error.value.title);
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
        toast.error(error.value.detail ?? error.value.title);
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
          <form.AppField name="dimension">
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
                toast.error(error.value.detail ?? error.value.title);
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

function Restock({ stock }: { stock: Stock }) {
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
        <RestockForm onDone={() => setOpen(false)} stock={stock} />
      </PopoverContent>
    </Popover>
  );
}

function RestockForm({ onDone, stock }: { onDone: () => void; stock: Stock }) {
  const [move, setMove] = useState<Move>("receive");
  const { sign } = MOVES[move];
  const form = useAppForm({
    defaultValues: { amount: Number.NaN },
    validators: { onSubmit: standardSchema(sign ? moved : counted) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { amount } }) => {
      const { error } = await api
        .inventories({ id: stock.id })
        .patch(sign ? { adjust: sign * amount } : { count: amount });
      if (error) {
        toast.error(error.value.detail ?? error.value.title);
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
      <form.Subscribe selector={(state) => state.values.amount}>
        {(amount) => {
          const next = sign
            ? stock.quantity + sign * (amount || 0)
            : (amount || 0) - stock.reserved;
          return (
            <>
              {sign ? (
                <p
                  aria-live="polite"
                  className="bg-muted flex items-center justify-between gap-2 rounded-md px-2.5 py-2 tabular-nums"
                >
                  <span className="text-muted-foreground">
                    {formatStock(stock.quantity, stock.dimension)}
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
                    <span>{formatStock(stock.reserved, stock.dimension)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {formatStock(stock.quantity, stock.dimension)}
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

function StockLevel({ stock }: { stock: Stock }) {
  const state = STATE[stock.state];
  const max = stock.lowStockAt * 4 || stock.quantity || 1;
  const quantity = formatStock(stock.quantity, stock.dimension);
  const blocked =
    stock.mostUsage !== null &&
    stock.quantity > 0 &&
    stock.quantity < stock.mostUsage;
  const note = blocked
    ? `a variant needs ${formatStock(stock.mostUsage ?? 0, stock.dimension)}`
    : stock.lowStockAt &&
      `alert at ${formatStock(stock.lowStockAt, stock.dimension)}`;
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
          {stock.reserved ? (
            <span className="text-muted-foreground text-xs font-normal">
              · {formatStock(stock.reserved, stock.dimension)} reserved
            </span>
          ) : null}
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

const STATES = [
  ["all", "All", "text-muted-foreground"],
  ["out", "Out", "text-destructive"],
  ["low", "Low", "text-warning"],
] as const;

function Overview({ facets }: { facets: InventoryModel.facets }) {
  const { all, out, low } = facets.state;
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
          value: formatCount(out + low),
          hint: `${formatCount(out)} out`,
          tone: out ? "destructive" : undefined,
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

const ownersOf = (facets: InventoryModel.facets) =>
  [
    ["all", "All", facets.owner.shared + facets.owner.product],
    ["shared", "Shared", facets.owner.shared],
    ["product", "Products", facets.owner.product],
  ] as const;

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
      <StockDialog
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
  facets: loadedFacets,
  query,
}: {
  facets: InventoryModel.facets;
  query: StocksQuery;
}) {
  const { pages, fetchNext, hasNext, isFetching, error } = useInfiniteQuery(
    (index) => api.inventories.get.live({ query: pageQuery(query, index) }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const stocks = pages.flat();
  const { data: facets = loadedFacets } = useQuery(
    api.inventories.facets.get.live({ query }),
  );
  const sentinel = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!(node && hasNext) || isFetching || error) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        fetchNext();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [error, fetchNext, hasNext, isFetching]);
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/stocks", search, replace: true }),
  );
  const [current] = state;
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
                  <TableHead className="pl-4">Stock</TableHead>
                  <TableHead className="hidden md:table-cell">
                    <ColumnHeader
                      filtered={Boolean(current.owner)}
                      title="Belongs To"
                    >
                      <OwnerFilter facets={facets} state={state} />
                    </ColumnHeader>
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    <ColumnHeader
                      filtered={Boolean(current.state)}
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
                          <span className="bg-muted text-muted-foreground hidden size-8 shrink-0 place-items-center rounded-lg sm:grid">
                            <Icon aria-hidden="true" className="size-4" />
                          </span>
                          <div className="grid min-w-0">
                            <span className="truncate font-medium first-letter:uppercase">
                              {stock.name}
                            </span>
                            <span className="text-muted-foreground text-xs">
                              {label(stock.dimension)}
                            </span>
                            {stock.productName ? (
                              <span className="text-muted-foreground block truncate text-xs first-letter:uppercase md:hidden">
                                {stock.productName}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2 sm:hidden">
                          <StockLevel stock={stock} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-56 md:table-cell">
                        {stock.productId ? (
                          <Link
                            className="block truncate first-letter:uppercase hover:underline"
                            search={{ edit: stock.productId }}
                            to="/products"
                          >
                            {stock.productName}
                          </Link>
                        ) : (
                          <Badge variant="secondary">Shared</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden w-2/5 sm:table-cell">
                        <StockLevel stock={stock} />
                      </TableCell>
                      <TableCell className="pr-4">
                        <div className="flex justify-end gap-1">
                          <Restock stock={stock} />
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
          <p
            className="text-muted-foreground flex h-8 items-center justify-center gap-2 text-xs tabular-nums"
            ref={sentinel}
          >
            {isFetching ? <Spinner /> : null}
            Showing {formatCount(stocks.length)} of{" "}
            {formatCount(facets.state[query.state ?? "all"])}, most urgent first
            {error ? (
              <Button onClick={fetchNext} size="xs" variant="outline">
                Couldn’t load more. Retry
              </Button>
            ) : null}
          </p>
        </div>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No stocks found</EmptyTitle>
            <EmptyDescription>
              {query.name || query.state || query.owner
                ? "Try another search, or clear the filters."
                : "Stocks appear here once a product has variants, or when you create a shared one."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}
