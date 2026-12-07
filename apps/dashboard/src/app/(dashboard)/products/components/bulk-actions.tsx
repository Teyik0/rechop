import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@spice-world/ui/components/alert-dialog";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@spice-world/ui/components/dropdown-menu";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { label } from "../../../../lib/format";
import type { ProductsQuery } from "./products-query";
import { STATUSES } from "./products-query";

export const ON_DARK =
  "text-background hover:bg-background/15 hover:text-background dark:hover:bg-background/15 aria-expanded:bg-background/15 aria-expanded:text-background";

export function BulkActions({
  products,
  onDone,
}: {
  products: { id: string; version: number }[];
  onDone: () => void;
}) {
  const [change, setChange] = useState<{
    label: string;
    status: NonNullable<ProductsQuery["status"]>;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () =>
    startTransition(async () => {
      if (!change) {
        return;
      }
      const { data, error } = await api.products.bulk.patch({
        products: products.map(({ id, version }) => ({
          id,
          version,
          status: change.status,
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
