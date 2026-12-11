import type * as InventoryModel from "@spice-world/server/modules/inventories/model";
import { MAX_ASSEMBLY } from "@spice-world/server/modules/inventories/model";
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
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@spice-world/ui/components/field";
import { Input } from "@spice-world/ui/components/input";
import { Skeleton } from "@spice-world/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import { useQuery } from "@teyik0/furin/client";
import { PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatCount, formatStock } from "../../../../lib/format";

type Ingredient = InventoryModel.assemblyStock;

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
  onAssembled,
  variantId,
  available,
}: {
  available: number;
  name: string;
  onAssembled: () => void;
  variantId: string;
}) {
  const [open, setOpen] = useState(false);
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
        <PackageCheckIcon data-icon="inline-start" />
        Assemble…
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        {open ? (
          <AssembleForm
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
  name,
  onDone,
  variantId,
}: {
  name: string;
  onDone: () => void;
  variantId: string;
}) {
  const { data: recipe, error } = useQuery(
    api.inventories.assembly({ variantId }).get.live(),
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
      name={name}
      onDone={onDone}
      recipe={recipe}
      variantId={variantId}
    />
  );
}

function RecipeForm({
  name,
  onDone,
  recipe,
  variantId,
}: {
  name: string;
  onDone: () => void;
  recipe: InventoryModel.assemblyResult;
  variantId: string;
}) {
  const [quantity, setQuantity] = useState(1);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const most = Math.min(recipe.available, MAX_ASSEMBLY);
  const valid = Number.isInteger(quantity) && quantity >= 1 && quantity <= most;
  const tooMany = Number.isInteger(quantity) && quantity > most;
  const quantityProblem = tooMany
    ? `Only ${formatCount(most)} can be assembled ${most < recipe.available ? "at once" : "now"}.`
    : problem;
  const submit = async () => {
    if (!valid) {
      setProblem(`Assemble from 1 to ${formatCount(most)}.`);
      return;
    }
    setBusy(true);
    try {
      const { data: stock, error: refused } = await api.inventories
        .assembly({ variantId })
        .post({ quantity });
      if (refused) {
        toastProblem(refused.value);
        return;
      }
      toast.success(
        `${formatCount(quantity)} ${quantity === 1 ? "pack" : "packs"} assembled: ${formatCount(stock.quantity)} ready.`,
      );
      onDone();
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
    >
      <DialogHeader>
        <DialogTitle>
          Assemble <span className="first-letter:uppercase">{name}</span>
        </DialogTitle>
        <DialogDescription>
          Take the items out of their stocks now. Orders take ready-made packs
          first, then assemble the rest from the items.
        </DialogDescription>
      </DialogHeader>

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
          <FieldDescription>
            {formatCount(recipe.available)} possible
          </FieldDescription>
          {quantityProblem ? <FieldError>{quantityProblem}</FieldError> : null}
        </Field>
        <ReadyCount added={valid ? quantity : 0} ready={recipe.ready ?? 0} />
      </div>

      <RecipeTable packs={valid ? quantity : 0} stocks={recipe.stocks} />

      <p className="text-muted-foreground text-sm">
        Units reserved by orders stay untouched. To undo, count or write off the
        stocks.
      </p>

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button disabled={busy} type="submit">
          {busy
            ? "Assembling…"
            : `Assemble ${valid ? formatCount(quantity) : ""}`.trim()}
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
  packs,
  stocks,
}: {
  packs: number;
  stocks: Ingredient[];
}) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Stock</TableHead>
            <TableHead className="text-right">Per pack</TableHead>
            <TableHead className="text-right">Uses</TableHead>
            <TableHead className="text-right">Left after</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stocks.map((stock) => {
            const uses = stock.perPack * packs;
            const left = stock.quantity - uses;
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
                  {packs ? formatStock(uses, stock.dimension) : "—"}
                </TableCell>
                <TableCell
                  className={`text-right tabular-nums ${packs ? leftTone(left, stock) : ""}`}
                >
                  {formatStock(stock.quantity, stock.dimension)} →{" "}
                  {packs ? formatStock(left, stock.dimension) : "—"}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
