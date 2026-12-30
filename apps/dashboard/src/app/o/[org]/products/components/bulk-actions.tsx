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

import { useAsk } from "../../../../../components/chat";
import { problemLines, toastProblem } from "../../../../../components/toaster";
import { ON_DARK } from "../../../../../components/unsaved-bar";
import { api } from "../../../../../lib/api";
import { formatRate, plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { ProductsQuery } from "./products-query";
import { STATUS, STATUSES } from "./products-query";
import { askRates, rateItems } from "./vat-rates";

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

  if (!moved.length) {
    toast.info(carried ? m.products_already_in() : m.products_already_out());
  } else if (carried && unpriced) {
    toast.warning(
      `${m.products_added(plural(moved.length))} ${m.products_added_unpriced(plural(unpriced))}`,
    );
  } else {
    toast.success(
      (carried ? m.products_added : m.products_removed)(plural(moved.length)),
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
          toast.error(m.products_bulk_refused(plural(rejected.length)), {
            description: (
              <ul className="list-disc pl-4">
                {rejected.map((problem) => (
                  <li key={problem.id}>
                    {m.products_bulk_problem({
                      name: problem.name ?? m.products_unknown(),
                      problem: problemLines(problem).join(" "),
                    })}
                  </li>
                ))}
              </ul>
            ),
          });
          return;
        }
        toastProblem(error.value);
        return;
      }
      toast.success(m.products_updated_count(plural(data.count)));
      onDone();
    });

  return (
    <div
      aria-label={m.products_bulk()}
      className="bg-foreground text-background fixed inset-x-0 bottom-6 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-1 overflow-x-auto rounded-xl p-1.5 pl-4 shadow-lg"
      role="toolbar"
    >
      <span className="mr-2 text-sm font-medium whitespace-nowrap tabular-nums">
        {m.products_selected(plural(products.length))}
        <span className="text-background/60 font-normal">
          {" "}
          · {m.products_loaded_only()}
        </span>
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          {m.products_set_status()}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            {STATUSES.map((status) => (
              <DropdownMenuItem
                key={status}
                onClick={() =>
                  setChange({
                    label: m.products_change_status({
                      status: STATUS[status](),
                    }),
                    status,
                  })
                }
              >
                {STATUS[status]()}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          {m.products_set_vat()}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-max max-w-80">
          <DropdownMenuGroup>
            {rateItems().map(({ label: text, rate: taxRate }) => (
              <DropdownMenuItem
                key={taxRate}
                onClick={() =>
                  setChange({
                    label: m.products_change_vat({ rate: formatRate(taxRate) }),
                    taxRate,
                  })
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
              {m.products_ask_rates()}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className={ON_DARK} size="sm" variant="ghost" />}
        >
          {m.products_perishable()}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-max max-w-72">
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={() =>
                setChange({
                  label: m.products_change_perishable(),
                  perishable: true,
                })
              }
            >
              {m.products_mark_perishable()}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                setChange({
                  label: m.products_change_not_perishable(),
                  perishable: false,
                })
              }
            >
              {m.products_mark_not_perishable()}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {store ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button className={ON_DARK} size="sm" variant="ghost" />}
          >
            {m.products_store()}
            <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-max max-w-72">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() =>
                  setChange({
                    label: m.products_add_to({ store: store.name }),
                    carried: true,
                  })
                }
              >
                {m.products_add_to({ store: store.name })}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  setChange({
                    label: m.products_remove_from({ store: store.name }),
                    carried: false,
                  })
                }
              >
                {m.products_remove_from({ store: store.name })}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <span className="bg-background/25 mx-1 h-5 w-px" />
      <Button
        aria-label={m.products_clear_selection()}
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
              {m.products_update_title(plural(products.length))}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {m.products_update_hint({ change: change?.label ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>
              {m.common_cancel()}
            </AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={apply}>
              {m.products_update()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
