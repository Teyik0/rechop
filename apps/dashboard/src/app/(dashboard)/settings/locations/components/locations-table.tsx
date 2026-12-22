import * as LocationModel from "@rechop/server/modules/locations/model";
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
import { FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useQuery } from "@teyik0/furin/client";
import { MapPinIcon, PencilIcon, PlusIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatCount, formatDate, formatList } from "../../../../../lib/format";
import { LOCATION_REFUSALS } from "../constants";

type Location = LocationModel.locationResult;
type StockPool = LocationModel.stockPoolResult;

const refusalOf = (problem: unknown) => {
  const code =
    typeof problem === "object" && problem !== null && "code" in problem
      ? problem.code
      : undefined;
  return typeof code === "string" && Object.hasOwn(LOCATION_REFUSALS, code)
    ? LOCATION_REFUSALS[code as keyof typeof LOCATION_REFUSALS]
    : undefined;
};

const toastRefusal = (problem: Parameters<typeof toastProblem>[0]) => {
  const refusal = refusalOf(problem);
  if (!refusal) {
    toastProblem(problem);
    return;
  }
  const [title, description] = refusal;
  toast.error(title, { description });
};

export function LocationDialog({
  first,
  location,
  trigger,
}: {
  first?: boolean;
  location?: Location;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <LocationForm
          first={first}
          location={location}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function LocationForm({
  first,
  location,
  onDone,
}: {
  first?: boolean;
  location?: Location;
  onDone: () => void;
}) {
  const shown = useRef<HTMLFormElement>(null);
  const close = () => {
    if (shown.current) {
      onDone();
    }
  };
  const form = useAppForm({
    defaultValues: { name: location?.name ?? "" },
    validators: { onSubmit: standardSchema(LocationModel.postBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      if (!location) {
        const { error } = await api.locations.post(value);
        if (error) {
          toastRefusal(error.value);
          return;
        }
        toast.success("Location created.");
        close();
        return;
      }
      if (value.name === location.name) {
        close();
        return;
      }
      const { error } = await api
        .locations({ locationId: location.id })
        .patch(value);
      if (error) {
        toastRefusal(error.value);
        return;
      }
      toast.success("Location renamed.");
      close();
    },
  });

  return (
    <form
      action={submitOnce(form)}
      className="grid gap-6"
      noValidate
      ref={shown}
    >
      <DialogHeader>
        <DialogTitle>{location ? location.name : "New Location"}</DialogTitle>
        <DialogDescription>
          {first
            ? "Your first location: stock counted without picking a location goes here."
            : "A warehouse or a shop that holds stock. Stores sell what it holds once their stock pool lists it."}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              autoComplete="off"
              label="Name"
              placeholder="Lyon warehouse…"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        {location ? (
          <ConfirmDelete
            className="sm:mr-auto"
            description="It is refused while the location holds stock, once an order reserved or shipped stock there, or if it is the only location of a stock pool. This cannot be undone."
            kind="Location"
            name={location.name}
            onConfirm={async () => {
              const { error } = await api
                .locations({ locationId: location.id })
                .delete();
              if (error) {
                toastRefusal(error.value);
                return;
              }
              toast.success("Location deleted.");
              close();
            }}
          />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>
          {location ? "Save Location" : "Create Location"}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

function Pools({
  location,
  pools,
}: {
  location: Location;
  pools: Map<string, StockPool>;
}) {
  const count = location.pools.length;
  if (!count) {
    return (
      <div className="grid">
        <span className="text-warning">No pool</span>
        <span className="text-muted-foreground text-xs">
          No store sells what it holds
        </span>
      </div>
    );
  }
  const names = location.pools.flatMap((id) => pools.get(id)?.name ?? []);
  const stores = new Set(
    location.pools.flatMap((id) => pools.get(id)?.stores ?? []),
  ).size;
  return (
    <div className="grid min-w-0">
      <span className="truncate tabular-nums">
        {formatCount(count)} {count === 1 ? "pool" : "pools"}
        <span className="text-muted-foreground">
          {names.length ? ` · ${formatList(names)}` : ""}
        </span>
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">
        Sold by {formatCount(stores)} {stores === 1 ? "store" : "stores"}
      </span>
    </div>
  );
}

export function LocationsTable() {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const { data: pools = [] } = useQuery(api["stock-pools"].get.live());
  const poolsById = new Map(pools.map((pool) => [pool.id, pool]));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          Where your stock is kept. Each store sells what the locations of its
          stock pool hold, and tries to ship each order from as few of them as
          it can.
        </p>
        <LocationDialog
          trigger={
            <Button className="sm:ml-auto" size="sm" type="button">
              <PlusIcon data-icon="inline-start" />
              New Location
            </Button>
          }
        />
      </div>
      <div className="bg-card ring-foreground/10 overflow-hidden rounded-xl ring-1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">Location</TableHead>
              <TableHead>Stock Pools</TableHead>
              <TableHead className="hidden sm:table-cell">Added</TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.map((location, index) => (
              <TableRow key={location.id}>
                <TableCell className="pl-4">
                  <div className="flex items-center gap-3">
                    <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                      <MapPinIcon aria-hidden="true" className="size-4" />
                    </span>
                    <div className="grid min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium">
                          {location.name}
                        </span>
                        {index === 0 ? (
                          <span
                            className="text-muted-foreground shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title="Stock counted without picking a location goes here"
                          >
                            Default
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-72">
                  <Pools location={location} pools={poolsById} />
                </TableCell>
                <TableCell className="text-muted-foreground hidden tabular-nums sm:table-cell">
                  {formatDate(location.createdAt)}
                </TableCell>
                <TableCell className="pr-4">
                  <div className="flex justify-end">
                    <LocationDialog
                      first={index === 0}
                      location={location}
                      trigger={
                        <Button
                          aria-label={`Edit ${location.name}`}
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
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
