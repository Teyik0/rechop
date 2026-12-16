import { MAX_ASSEMBLY } from "@rechop/server/modules/inventories/constants";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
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
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import { Skeleton } from "@rechop/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { useQuery } from "@teyik0/furin/client";
import { PackageCheckIcon, PackageOpenIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatCount, formatStock } from "../../../../lib/format";
import { StockLocationField } from "./stock-location";

type Ingredient = InventoryModel.assemblyStock;

const MODES = {
  assemble: {
    verb: "Assemble",
    busy: "Assembling…",
    done: "assembled",
    icon: PackageCheckIcon,
    sign: 1,
    moved: "Uses",
    intro:
      "Take the items out of their stocks now. Orders take ready-made packs first, then assemble the rest from the items.",
    note: "Units reserved by orders stay untouched. Take packs apart to put their items back.",
  },
  disassemble: {
    verb: "Take apart",
    busy: "Taking apart…",
    done: "taken apart",
    icon: PackageOpenIcon,
    sign: -1,
    moved: "Returns",
    intro:
      "Put the items of ready-made packs back into their stocks, as the pack is made now.",
    note: "Ready-made packs held by orders stay in the pack’s stock.",
  },
} as const;

type Mode = keyof typeof MODES;

const send = (
  mode: Mode,
  variantId: string,
  body: InventoryModel.assembleBody,
) =>
  mode === "assemble"
    ? api.inventories.assembly({ variantId }).post(body)
    : api.inventories.disassembly({ variantId }).post(body);

const leftTone = (left: number, { perPack, lowStockAt }: Ingredient) => {
  if (left < perPack) {
    return "text-destructive";
  }
  return left <= lowStockAt ? "text-warning" : "";
};

const ownerOf = ({ name, productName }: Ingredient) => {
  if (!productName) {
    return "Shared stock";
  }
  return productName === name ? "Product stock" : productName;
};

export function AssembleDialog({
  name,
  mode,
  onAssembled,
  variantId,
  available,
}: {
  available: number;
  mode: Mode;
  name: string;
  onAssembled: () => void;
  variantId: string;
}) {
  const [open, setOpen] = useState(false);
  const { icon: Icon, verb } = MODES[mode];
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={
          <Button
            className="shrink-0"
            disabled={!available}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <Icon data-icon="inline-start" />
        {verb}…
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        {open ? (
          <AssembleForm
            mode={mode}
            name={name}
            onDone={() => {
              setOpen(false);
              onAssembled();
            }}
            variantId={variantId}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AssembleForm({
  mode,
  name,
  onDone,
  variantId,
}: {
  mode: Mode;
  name: string;
  onDone: () => void;
  variantId: string;
}) {
  const [locationId, setLocationId] = useState<string>();
  const { data: recipe, error } = useQuery(
    api.inventories
      .assembly({ variantId })
      .get.live({ query: locationId ? { locationId } : {} }),
  );
  if (error) {
    return (
      <DialogHeader>
        <DialogTitle>Couldn’t read this pack</DialogTitle>
        <DialogDescription>
          {error.value.detail ?? error.value.title}
        </DialogDescription>
      </DialogHeader>
    );
  }
  if (!recipe) {
    return (
      <div aria-busy="true" className="grid gap-4">
        <DialogTitle className="sr-only">Loading the pack</DialogTitle>
        <Skeleton className="h-9" />
        <Skeleton className="h-9 w-1/2" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  return (
    <RecipeForm
      key={recipe.locationId}
      mode={mode}
      name={name}
      onDone={onDone}
      onLocation={setLocationId}
      recipe={recipe}
      variantId={variantId}
    />
  );
}

function RecipeForm({
  mode,
  name,
  onDone,
  onLocation,
  recipe,
  variantId,
}: {
  mode: Mode;
  name: string;
  onDone: () => void;
  onLocation: (locationId: string) => void;
  recipe: InventoryModel.assemblyResult;
  variantId: string;
}) {
  const [quantity, setQuantity] = useState(1);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = useRef<HTMLFormElement>(null);

  const text = MODES[mode];
  const ready = recipe.ready ?? 0;
  const possible = mode === "assemble" ? recipe.available : ready;
  const most = Math.min(possible, MAX_ASSEMBLY);
  const valid = Number.isInteger(quantity) && quantity >= 1 && quantity <= most;
  const tooMany = Number.isInteger(quantity) && quantity > most;
  const quantityProblem = tooMany
    ? `Only ${formatCount(most)} can be ${text.done} ${most < possible ? "at once" : "now"}.`
    : problem;
  const packs = valid ? quantity : 0;
  const submit = async () => {
    if (!valid) {
      setProblem(`${text.verb} from 1 to ${formatCount(most)}.`);
      return;
    }
    setBusy(true);
    try {
      const { data: stock, error: refused } = await send(mode, variantId, {
        quantity,
        locationId: recipe.locationId,
      });
      if (refused) {
        toastProblem(refused.value);
        return;
      }
      toast.success(
        `${formatCount(quantity)} ${quantity === 1 ? "pack" : "packs"} ${text.done}: ${formatCount(stock.quantity)} ready.`,
      );
      if (shown.current) {
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="grid gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      ref={shown}
    >
      <DialogHeader>
        <DialogTitle>
          {text.verb} <span className="first-letter:uppercase">{name}</span>
        </DialogTitle>
        <DialogDescription>{text.intro}</DialogDescription>
      </DialogHeader>

      <StockLocationField
        description="Packs are assembled and taken apart within one location."
        disabled={busy}
        label="Location"
        onChange={onLocation}
        value={recipe.locationId}
      />

      <div className="grid gap-4 sm:grid-cols-[9rem_1fr] sm:items-start">
        <Field data-invalid={Boolean(quantityProblem) || undefined}>
          <FieldLabel htmlFor="assemble-quantity">Quantity</FieldLabel>
          <Input
            aria-invalid={Boolean(quantityProblem) || undefined}
            id="assemble-quantity"
            inputMode="numeric"
            max={most}
            min={1}
            onChange={(event) => {
              setProblem("");
              setQuantity(event.target.valueAsNumber);
            }}
            type="number"
            value={Number.isNaN(quantity) ? "" : quantity}
          />
          <FieldDescription>{formatCount(possible)} possible</FieldDescription>
          {quantityProblem ? <FieldError>{quantityProblem}</FieldError> : null}
        </Field>
        <ReadyCount added={text.sign * packs} ready={ready} />
      </div>

      <RecipeTable
        change={-text.sign * packs}
        moved={text.moved}
        stocks={recipe.stocks}
      />

      <p className="text-muted-foreground text-sm">{text.note}</p>

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button disabled={busy} type="submit">
          {busy
            ? text.busy
            : `${text.verb} ${valid ? formatCount(quantity) : ""}`.trim()}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ReadyCount({ added, ready }: { added: number; ready: number }) {
  return (
    <div className="bg-muted/50 grid gap-1 rounded-lg border px-4 py-3">
      <span className="text-muted-foreground text-sm">Ready-made</span>
      <span className="text-2xl font-semibold tabular-nums">
        {formatCount(ready)}
        {added ? (
          <span className="text-muted-foreground font-normal">
            {" "}
            → {formatCount(ready + added)}
          </span>
        ) : null}
      </span>
      <span className="text-muted-foreground text-xs">
        Kept in the pack’s own stock.
      </span>
    </div>
  );
}

function RecipeTable({
  change,
  moved,
  stocks,
}: {
  change: number;
  moved: string;
  stocks: Ingredient[];
}) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Stock</TableHead>
            <TableHead className="text-right">Per pack</TableHead>
            <TableHead className="text-right">{moved}</TableHead>
            <TableHead className="text-right">Left after</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stocks.map((stock) => {
            const uses = stock.perPack * Math.abs(change);
            const left = stock.quantity + stock.perPack * change;
            return (
              <TableRow key={stock.inventoryId}>
                <TableCell>
                  <span className="grid min-w-0">
                    <span className="truncate font-medium first-letter:uppercase">
                      {stock.name}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {ownerOf(stock)}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatStock(stock.perPack, stock.dimension)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {change ? formatStock(uses, stock.dimension) : "—"}
                </TableCell>
                <TableCell
                  className={`text-right tabular-nums ${change ? leftTone(left, stock) : ""}`}
                >
                  {formatStock(stock.quantity, stock.dimension)} →{" "}
                  {change ? formatStock(left, stock.dimension) : "—"}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
