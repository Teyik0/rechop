import type * as ProductModel from "@rechop/server/modules/products/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import { ChevronDownIcon, SparklesIcon, XIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { useAsk } from "../../../../components/chat";
import { toastProblem } from "../../../../components/toaster";
import { ON_DARK } from "../../../../components/unsaved-bar";
import { api } from "../../../../lib/api";
import { formatRate, label } from "../../../../lib/format";
import type { ProductsQuery } from "./products-query";
import { STATUSES } from "./products-query";
import { askRates, RATE_ITEMS } from "./vat-rates";

type Change = { label: string } & (
  | { status: NonNullable<ProductsQuery["status"]> }
  | { taxRate: ProductModel.taxRate }
  | { perishable: boolean }
  | { carried: boolean }
);

function announceAssortment(
  products: { carried: boolean | null; priceMin: number | null }[],
  carried: boolean,
) {
  const moved = products.filter((product) => product.carried !== carried);
  const unpriced = moved.filter(({ priceMin }) => priceMin === null).length;
  const count = `${moved.length} ${moved.length === 1 ? "product" : "products"}`;
  if (!moved.length) {
    toast.info(
      `Every selected product is already ${carried ? "in" : "out of"} the store.`,
    );
  } else if (carried && unpriced) {
    toast.warning(
      `${count} added to the store. ${unpriced} of them have no price in it, so it does not sell them yet.`,
    );
  } else {
    toast.success(
      `${count} ${carried ? "added to" : "removed from"} the store.`,
    );
  }
}

export function BulkActions({
  products,
  onDone,
  store,
}: {
  products: Pick<
    ProductModel.productListItem,
    | "carried"
    | "description"
    | "id"
    | "kind"
    | "name"
    | "priceMin"
    | "taxRate"
    | "version"
  >[];
  onDone: () => void;
  store?: { id: string; name: string; version: number };
}) {
  const ask = useAsk();
  const [change, setChange] = useState<Change | null>(null);
  const [pending, startTransition] = useTransition();

  const assort = (
    { id: storeId, version }: { id: string; version: number },
    carried: boolean,
  ) =>
    startTransition(async () => {
      const ids = products.map(({ id }) => id);
      const { error } = await api
        .stores({ storeId })
        .patch(
          { products: carried ? { add: ids } : { remove: ids } },
          { headers: { "x-version": version } },
        );
      setChange(null);
      if (error) {
        toastProblem(error.value);
        return;
      }
      announceAssortment(products, carried);
      onDone();
    });

  const apply = () =>
    startTransition(async () => {
      if (!change) {
        return;
      }
      if ("carried" in change) {
        if (store) {
          assort(store, change.carried);
        }
        return;
      }
      const { label: _label, ...fields } = change;
      const { data, error } = await api.products.bulk.patch({
        products: products.map(({ id, version }) => ({
          id,
          version,
          ...fields,
        })),
      });
      setChange(null);
      if (error) {
        if ("details" in error.value) {
          const { products: rejected } = error.value.details;
          toast.error(
            `No product was updated: ${rejected.length} need a fix first.`,
            {
              description: (
                <ul className="list-disc pl-4">
                  {rejected.map((problem) => (
                    <li key={problem.id}>
                      {problem.name ?? "Unknown product"}: {problem.detail}
                    </li>
                  ))}
                </ul>
              ),
            },
          );
          return;
        }
        toastProblem(error.value);
        return;
      }
      toast.success(`${data.count} products updated.`);
      onDone();
    });

  return (
    <div
      aria-label="Bulk actions"
      className="bg-foreground text-background fixed inset-x-0 bottom-6 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-1 overflow-x-auto rounded-xl p-1.5 pl-4 shadow-lg"
      role="toolbar"
    >
      <span className="mr-2 text-sm font-medium whitespace-nowrap tabular-nums">
        {products.length} selected
        <span className="text-background/60 font-normal">
          {" "}
          · loaded rows only
        </span>
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          Set Status
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            {STATUSES.map((status) => (
              <DropdownMenuItem
                key={status}
                onClick={() =>
                  setChange({
                    label: `Status → ${status.toLowerCase()}`,
                    status,
                  })
                }
              >
                {label(status)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          Set VAT
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-max max-w-80">
          <DropdownMenuGroup>
            {RATE_ITEMS.map(({ label: text, rate: taxRate }) => (
              <DropdownMenuItem
                key={taxRate}
                onClick={() =>
                  setChange({ label: `VAT → ${formatRate(taxRate)}`, taxRate })
                }
              >
                {text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => ask(askRates(products))}>
              <SparklesIcon />
              Ask AI for the right rates
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          Perishable
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-max max-w-72">
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={() =>
                setChange({
                  label: "Perishable: customers cannot withdraw from it",
                  perishable: true,
                })
              }
            >
              Mark as Perishable
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                setChange({
                  label: "Not perishable: customers can withdraw from it",
                  perishable: false,
                })
              }
            >
              Mark as Not Perishable
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {store ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button className={ON_DARK} size="sm" variant="ghost" />}
          >
            Store
            <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-max max-w-72">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() =>
                  setChange({ label: `Add to ${store.name}`, carried: true })
                }
              >
                Add to {store.name}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  setChange({
                    label: `Remove from ${store.name}`,
                    carried: false,
                  })
                }
              >
                Remove from {store.name}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <span className="bg-background/25 mx-1 h-5 w-px" />
      <Button
        aria-label="Clear selection"
        className={ON_DARK}
        onClick={onDone}
        size="icon-sm"
        variant="ghost"
      >
        <XIcon />
      </Button>
      <AlertDialog
        onOpenChange={(open) => (open ? null : setChange(null))}
        open={Boolean(change)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Update {products.length} products?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {change?.label}. This applies to every selected product at once.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={apply}>
              Update Products
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
