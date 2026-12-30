import * as InventoryModel from "@rechop/server/modules/inventories/model";
import { Button } from "@rechop/ui/components/button";
import { Field, FieldLabel } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SelectField,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@rechop/ui/components/popover";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useQuery } from "@teyik0/furin/client";
import { ArrowLeftRightIcon, ArrowRightIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { problemLines, toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatStock } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { StockInput } from "../../products/components/stock";

type Stock = InventoryModel.inventoryResult;
type Level = InventoryModel.stockLevel;

export function StockLocations({
  locationId,
  stock,
}: {
  locationId: string | undefined;
  stock: Stock;
}) {
  const { data: locations } = useQuery(api.locations.get.live());
  return locations && locations.length > 1 ? (
    <Levels startAt={locationId} stock={stock} />
  ) : null;
}

function Levels({
  startAt,
  stock,
}: {
  startAt: string | undefined;
  stock: Stock;
}) {
  const { data: levels, error } = useQuery(
    api.inventories({ id: stock.id }).levels.get.live(),
  );
  if (error) {
    return (
      <p className="text-destructive text-sm">
        {problemLines(error.value).join("\n")}
      </p>
    );
  }
  return (
    <section aria-labelledby="stock-locations" className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium" id="stock-locations">
          {m.stocks_by_location()}
        </h3>
        {levels ? (
          <Transfer levels={levels} startAt={startAt} stock={stock} />
        ) : null}
      </div>
      {levels ? (
        <table className="w-full text-sm tabular-nums">
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th className="pb-1 text-left font-normal" scope="col">
                {m.common_location_one()}
              </th>
              <th className="pb-1 text-right font-normal" scope="col">
                {m.stocks_on_hand()}
              </th>
              <th className="pb-1 text-right font-normal" scope="col">
                {m.stocks_reserved()}
              </th>
              <th className="pb-1 text-right font-normal" scope="col">
                {m.stocks_sellable()}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y border-y">
            {levels.map((level) => (
              <tr key={level.locationId}>
                <th className="py-2 pr-2 text-left font-normal" scope="row">
                  {level.locationName}
                </th>
                <td className="text-muted-foreground px-2 text-right">
                  {formatStock(level.onHand, stock.dimension)}
                </td>
                <td className="text-muted-foreground px-2 text-right">
                  {level.reserved
                    ? formatStock(level.reserved, stock.dimension)
                    : "—"}
                </td>
                <td
                  className={`pl-2 text-right font-medium ${level.quantity ? "" : "text-muted-foreground"}`}
                >
                  {formatStock(level.quantity, stock.dimension)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Skeleton aria-busy="true" className="h-28" />
      )}
    </section>
  );
}

function Transfer({
  levels,
  startAt,
  stock,
}: {
  levels: Level[];
  startAt: string | undefined;
  stock: Stock;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            disabled={!levels.some((level) => level.quantity > 0)}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <ArrowLeftRightIcon data-icon="inline-start" />
        {m.stocks_transfer()}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3 p-3">
        <TransferForm
          levels={levels}
          onDone={() => setOpen(false)}
          startAt={startAt}
          stock={stock}
        />
      </PopoverContent>
    </Popover>
  );
}

function TransferForm({
  levels,
  onDone,
  startAt,
  stock,
}: {
  levels: Level[];
  onDone: () => void;
  startAt: string | undefined;
  stock: Stock;
}) {
  const here = levels.find((level) => level.locationId === startAt);
  const start = here?.quantity
    ? here
    : (levels.find((level) => level.quantity > 0) ?? levels[0]);
  const end =
    here && here !== start ? here : levels.find((level) => level !== start);
  const form = useAppForm({
    defaultValues: {
      from: start?.locationId ?? "",
      to: end?.locationId ?? "",
      quantity: Number.NaN,
    },
    validators: { onSubmit: standardSchema(InventoryModel.transferBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { error } = await api
        .inventories({ id: stock.id })
        .transfers.post(value);
      if (error) {
        const available =
          "available" in error.value ? error.value.available : undefined;
        if (typeof available === "number") {
          toast.error(m.stocks_transfer_short(), {
            description: m.stocks_transfer_short_hint({
              quantity: formatStock(available, stock.dimension),
              location: nameOf(levels, value.from),
            }),
          });
          return;
        }
        toastProblem(error.value);
        return;
      }
      toast.success(
        m.stocks_transferred({
          quantity: formatStock(value.quantity, stock.dimension),
          location: nameOf(levels, value.to),
        }),
      );
      onDone();
    },
  });
  const items = levels.map((level) => ({
    label: level.locationName,
    value: level.locationId,
  }));

  return (
    <form {...submitOnce(form)} className="grid gap-3" noValidate>
      <PopoverHeader>
        <PopoverTitle className="first-letter:uppercase">
          {m.stocks_transfer_named({ name: stock.name })}
        </PopoverTitle>
        <PopoverDescription>{m.stocks_transfer_hint()}</PopoverDescription>
      </PopoverHeader>
      <div className="grid grid-cols-2 gap-3">
        <form.AppField name="from">
          {() => <SelectField items={items} label={m.stocks_from()} required />}
        </form.AppField>
        <form.AppField name="to">
          {() => <SelectField items={items} label={m.stocks_to()} required />}
        </form.AppField>
      </div>
      <form.Field name="quantity">
        {(field) => (
          <Field>
            <FieldLabel htmlFor={field.name} required>
              {m.common_quantity()}
            </FieldLabel>
            <StockInput
              aria-invalid={!field.state.meta.isValid}
              dimension={stock.dimension}
              id={field.name}
              label={m.common_quantity()}
              name={field.name}
              onChange={field.handleChange}
              required
              value={field.state.value}
            />
          </Field>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values}>
        {(value) => {
          const source = levels.find(
            (level) => level.locationId === value.from,
          );
          const target = levels.find((level) => level.locationId === value.to);
          const moving = value.quantity || 0;
          const problem = transferProblem(value, source, stock);
          return (
            <>
              {problem ? (
                <p
                  aria-live="polite"
                  className="bg-muted text-destructive rounded-md px-2.5 py-2"
                >
                  {problem}
                </p>
              ) : null}
              {source && target && !problem ? (
                <div
                  aria-live="polite"
                  className="bg-muted grid gap-1 rounded-md px-2.5 py-2 tabular-nums"
                >
                  {(
                    [
                      [source, -moving],
                      [target, moving],
                    ] as const
                  ).map(([level, delta]) => (
                    <p
                      className="flex items-center justify-between gap-2"
                      key={level.locationId}
                    >
                      <span className="text-muted-foreground truncate">
                        {level.locationName}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="text-muted-foreground">
                          {formatStock(level.quantity, stock.dimension)}
                        </span>
                        <ArrowRightIcon
                          aria-hidden="true"
                          className="text-muted-foreground size-3.5"
                        />
                        <span className="font-semibold">
                          {formatStock(level.quantity + delta, stock.dimension)}
                        </span>
                      </span>
                    </p>
                  ))}
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  onClick={onDone}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {m.common_cancel()}
                </Button>
                <SubmitButton disabled={Boolean(problem)} size="sm">
                  {m.stocks_transfer()}
                </SubmitButton>
              </div>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

const transferProblem = (
  value: { from: string; quantity: number; to: string },
  source: Level | undefined,
  stock: Stock,
) => {
  if (value.from === value.to) {
    return m.stocks_same_location();
  }
  if (source && (value.quantity || 0) > source.quantity) {
    return m.stocks_can_spare({
      location: source.locationName,
      quantity: formatStock(source.quantity, stock.dimension),
    });
  }
  return null;
};

const nameOf = (levels: Level[], locationId: string) =>
  levels.find((level) => level.locationId === locationId)?.locationName ??
  m.stocks_the_location();
