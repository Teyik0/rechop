import { MAX_LOCATION_NAME } from "@rechop/server/modules/locations/constants";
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
import { t } from "elysia";
import { MapPinIcon, PlusIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Link, useNavigate } from "../../../../../../components/link";
import { ROW_LINK } from "../../../../../../components/row-link";
import { api } from "../../../../../../lib/api";
import { formatDate, formatList } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import { toastRefusal } from "./location-refusals";
import { missedCount } from "./missed-pickups";
import { OpeningStatus } from "./opening-status";

type Location = LocationModel.locationResult;

const locationForm = standardSchema(
  t.Object({
    name: t.With(LocationModel.postBody.properties.name, {
      error: () => m.rules_location_name({ max: MAX_LOCATION_NAME }),
    }),
  }),
);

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
  const navigate = useNavigate();
  const shown = useRef<HTMLFormElement>(null);
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: { onSubmit: locationForm },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { data, error } = await api.locations.post(value);
      if (error) {
        toastRefusal(error.value);
        return;
      }
      toast.success(m.locations_created(), {
        description: m.locations_created_note(),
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
        <DialogTitle>{m.locations_new()}</DialogTitle>
        <DialogDescription>{m.locations_new_note()}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              autoComplete="off"
              label={m.common_name()}
              placeholder={m.locations_name_placeholder()}
              required
            />
          )}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton>{m.locations_create()}</SubmitButton>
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
    return <span className="text-warning">{m.locations_no_store()}</span>;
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
          {m.locations_intro()}
        </p>
        <LocationDialog
          trigger={
            <Button className="sm:ml-auto" size="sm" type="button">
              <PlusIcon data-icon="inline-start" />
              {m.locations_new()}
            </Button>
          }
        />
      </div>
      <div className="bg-card ring-foreground/10 overflow-hidden rounded-xl ring-1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">{m.locations_location()}</TableHead>
              <TableHead>{m.locations_sold_by()}</TableHead>
              <TableHead>{m.locations_hours()}</TableHead>
              <TableHead className="hidden pr-4 sm:table-cell">
                {m.locations_added()}
              </TableHead>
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
                            title={m.locations_default_note()}
                          >
                            {m.locations_default()}
                          </span>
                        ) : null}
                        {location.pickup ? (
                          <span
                            className="text-success shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title={m.locations_pickup_note()}
                          >
                            {m.locations_pickup()}
                          </span>
                        ) : null}
                        {location.missedPickups.length ? (
                          <span
                            className="text-warning shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium"
                            title={m.locations_missed_note()}
                          >
                            {m.locations_missed(missedCount(location))}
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
                    <span className="text-muted-foreground">
                      {m.locations_not_shown()}
                    </span>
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
