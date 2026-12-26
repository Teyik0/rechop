import * as LocationModel from "@rechop/server/modules/locations/model";
import { withIsoDays } from "@rechop/server/modules/locations/opening-hours";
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
import { useMinute } from "@rechop/ui/hooks/use-minute";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useQuery } from "@teyik0/furin/client";
import { Link, useRouter } from "@teyik0/furin/link";
import { MapPinIcon, PlusIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ROW_LINK } from "../../../../../components/row-link";
import { api } from "../../../../../lib/api";
import { formatDate, formatList } from "../../../../../lib/format";
import { toastRefusal } from "./location-refusals";
import { missedCount } from "./missed-pickups";
import { OpeningStatus } from "./opening-status";

type Location = LocationModel.locationResult;

export function LocationDialog({ trigger }: { trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <NewLocationForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NewLocationForm({ onDone }: { onDone: () => void }) {
  const { navigate } = useRouter();
  const shown = useRef<HTMLFormElement>(null);
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: { onSubmit: standardSchema(LocationModel.postBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { data, error } = await api.locations.post(value);
      if (error) {
        toastRefusal(error.value);
        return;
      }
      toast.success("Location created.", {
        description:
          "No store sells from it yet: pick the ones that do in Sold By.",
      });
      if (shown.current) {
        onDone();
        await navigate({
          to: "/settings/locations/:id",
          params: { id: data.id },
        });
      }
    },
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate ref={shown}>
      <DialogHeader>
        <DialogTitle>New Location</DialogTitle>
        <DialogDescription>
          A warehouse or a shop that holds stock. You then pick the stores that
          sell what it holds.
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
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>Create Location</SubmitButton>
      </DialogFooter>
    </form>
  );
}

function SoldBy({
  names,
  stores,
}: {
  names: Map<string, string>;
  stores: Location["stores"];
}) {
  if (!stores.length) {
    return <span className="text-warning">No store</span>;
  }
  const sellers = formatList(stores.flatMap((id) => names.get(id) ?? []));
  return (
    <span className="block truncate" title={sellers}>
      {sellers}
    </span>
  );
}

export function LocationsTable() {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const { data: stores = [] } = useQuery(api.stores.get.live());
  const now = useMinute();
  const storeNames = new Map(stores.map(({ id, name }) => [id, name]));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          Where your stock is kept. Each store sells what its locations hold,
          and tries to ship each order from as few of them as it can.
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
              <TableHead>Sold By</TableHead>
              <TableHead>Opening Hours</TableHead>
              <TableHead className="hidden pr-4 sm:table-cell">Added</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.map((location, index) => (
              <TableRow className="relative" key={location.id}>
                <TableCell className="pl-4">
                  <div className="flex items-center gap-3">
                    <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                      <MapPinIcon aria-hidden="true" className="size-4" />
                    </span>
                    <div className="grid min-w-0">
                      <span className="flex items-center gap-1.5">
                        <Link
                          className={`${ROW_LINK} truncate font-medium`}
                          params={{ id: location.id }}
                          to="/settings/locations/:id"
                        >
                          {location.name}
                        </Link>
                        {index === 0 ? (
                          <span
                            className="text-muted-foreground shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title="Stock counted without picking a location goes here"
                          >
                            Default
                          </span>
                        ) : null}
                        {location.pickup ? (
                          <span
                            className="text-success shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title="Customers can collect their orders here"
                          >
                            Pickup
                          </span>
                        ) : null}
                        {location.missedPickups.length ? (
                          <span
                            className="text-warning shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title="Paid orders customers come to collect while this location is closed for pickup"
                          >
                            {missedCount(location)} while closed
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="max-w-72">
                  <SoldBy names={storeNames} stores={location.stores} />
                </TableCell>
                <TableCell className="tabular-nums">
                  {location.hours ? (
                    <OpeningStatus
                      now={now}
                      place={withIsoDays({
                        ...location,
                        hours: location.hours,
                      })}
                    />
                  ) : (
                    <span className="text-muted-foreground">Not shown</span>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden pr-4 tabular-nums sm:table-cell">
                  {formatDate(location.createdAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
