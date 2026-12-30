import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import { Checkbox } from "@rechop/ui/components/checkbox";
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
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { ArrowLeftRightIcon } from "lucide-react";
import type { ComponentProps, RefObject } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import type { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatStock } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { ParcelItem } from "./parcel-item";

type Order = OrderModel.orderResult;
type Parcel = Order["fulfillments"][number];
type Locations = LocationModel.locationResult[];

export interface Refusal {
  status: number;
  value: Parameters<typeof toastProblem>[0];
}

interface Short {
  available: number;
  dimension: Parameters<typeof formatStock>[1];
  inventoryId: string;
  name: string;
  needed: number;
}

export function MoveParcel({
  disabled,
  locations,
  onMoved,
  onRefused,
  order,
  parcel,
}: Omit<ComponentProps<typeof MoveForm>, "moving" | "onDone"> & {
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const moving = useRef(false);
  return (
    <Dialog
      onOpenChange={(next) => setOpen(next || moving.current)}
      open={open}
    >
      <DialogTrigger
        render={<Button disabled={disabled} type="button" variant="outline" />}
      >
        <ArrowLeftRightIcon data-icon="inline-start" />
        {m.orders_move()}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        {open ? (
          <MoveForm
            locations={locations}
            moving={moving}
            onDone={() => setOpen(false)}
            onMoved={onMoved}
            onRefused={onRefused}
            order={order}
            parcel={parcel}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({
  locations,
  moving,
  onDone,
  onMoved,
  onRefused,
  order,
  parcel,
}: {
  locations: Locations;
  moving: RefObject<boolean>;
  onDone: () => void;
  onMoved: (order: Order) => void;
  onRefused: (error: Refusal) => void;
  order: Order;
  parcel: Parcel;
}) {
  const [missing, setMissing] = useState<Short[]>([]);
  const nameOf = (id: string) =>
    locations.find((location) => location.id === id)?.name ??
    m.orders_move_unknown();
  const here = parcel.location.name;
  const several = parcel.items.length > 1;
  const form = useAppForm({
    defaultValues: {
      locationId: "",
      items: parcel.items.map(({ orderItemId }) => orderItemId),
    },
    listeners: { onChange: () => setMissing([]) },
    onSubmit: async ({ value: { items, locationId } }) => {
      moving.current = true;
      try {
        const { data, error } = await api
          .orders({ id: order.id })
          .fulfillments({ fulfillmentId: parcel.id })
          .move.post({
            locationId,
            ...(items.length < parcel.items.length && { items }),
          });
        if (error) {
          if (error.status === 409 && "missing" in error.value) {
            setMissing(error.value.missing);
            return;
          }
          onDone();
          onRefused(error);
          return;
        }
        onDone();
        onMoved(data);
        toast.success(
          m.orders_moved({
            number: order.number,
            place: nameOf(locationId),
          }),
        );
      } catch {
        onDone();
        onRefused({ status: 0, value: { detail: m.orders_move_lost() } });
      } finally {
        moving.current = false;
      }
    },
  });

  return (
    <form
      {...submitOnce(form)}
      className="grid min-w-0 grid-cols-1 gap-5"
      noValidate
    >
      <DialogHeader>
        <DialogTitle>
          {m.orders_move_title({ number: order.number })}
        </DialogTitle>
        <DialogDescription>
          {parcel.status === "PREPARED"
            ? m.orders_move_ready_hint({ place: here })
            : m.orders_move_hint({ place: here })}
        </DialogDescription>
      </DialogHeader>

      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => (
          <div className="contents" inert={submitting}>
            <form.AppField name="locationId">
              {(field) => (
                <field.SelectField
                  items={locations.flatMap(({ id, name }) =>
                    id === parcel.location.id
                      ? []
                      : [{ label: name, value: id }],
                  )}
                  label={m.orders_move_to()}
                  placeholder={m.orders_move_to_placeholder()}
                  required
                />
              )}
            </form.AppField>

            {several ? (
              <form.Field name="items">
                {(field) => (
                  <FieldSet>
                    <FieldLegend variant="label">
                      {m.orders_move_items()}
                    </FieldLegend>
                    <div
                      className="grid max-h-64 gap-3 overflow-y-auto"
                      data-slot="checkbox-group"
                    >
                      {parcel.items.map((item) => {
                        const id = `move-${parcel.id}-${item.orderItemId}`;
                        return (
                          <Field
                            key={item.orderItemId}
                            orientation="horizontal"
                          >
                            <Checkbox
                              checked={field.state.value.includes(
                                item.orderItemId,
                              )}
                              id={id}
                              onCheckedChange={(checked) =>
                                field.handleChange((picked) =>
                                  checked
                                    ? [...picked, item.orderItemId]
                                    : picked.filter(
                                        (one) => one !== item.orderItemId,
                                      ),
                                )
                              }
                            />
                            <FieldLabel className="font-normal" htmlFor={id}>
                              <ParcelItem item={item} />
                            </FieldLabel>
                          </Field>
                        );
                      })}
                    </div>
                  </FieldSet>
                )}
              </form.Field>
            ) : null}
          </div>
        )}
      </form.Subscribe>

      <form.Subscribe selector={(state) => state.values}>
        {({ items, locationId }) => {
          const joins = order.fulfillments.some(
            ({ location, status }) =>
              status === "PENDING" && location?.id === locationId,
          );
          return (
            <>
              <div aria-live="polite" className="empty:hidden">
                {missing.length ? (
                  <div className="bg-destructive/10 grid grid-cols-1 gap-1.5 rounded-md px-3 py-2.5">
                    <p className="text-destructive font-medium">
                      {m.orders_move_short({ place: nameOf(locationId) })}
                    </p>
                    <ul className="grid grid-cols-1 gap-1 tabular-nums">
                      {missing.map((stock) => (
                        <li
                          className="flex justify-between gap-3"
                          key={stock.inventoryId}
                        >
                          <span className="min-w-0 first-letter:uppercase">
                            {stock.name}
                          </span>
                          <span className="text-muted-foreground shrink-0">
                            {m.orders_move_short_stock({
                              available: formatStock(
                                stock.available,
                                stock.dimension,
                              ),
                              needed: formatStock(
                                stock.needed,
                                stock.dimension,
                              ),
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {joins && !missing.length ? (
                  <p className="bg-muted rounded-md px-3 py-2.5">
                    {m.orders_move_joins({ place: nameOf(locationId) })}
                  </p>
                ) : null}
              </div>
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {m.common_cancel()}
                </DialogClose>
                <SubmitButton
                  disabled={!(locationId && items.length) || missing.length > 0}
                >
                  {items.length < parcel.items.length && items.length
                    ? m.orders_move_submit_some({
                        some: items.length,
                        total: parcel.items.length,
                      })
                    : m.orders_move_submit()}
                </SubmitButton>
              </DialogFooter>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}
