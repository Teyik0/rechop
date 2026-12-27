import {
  MAX_EXCEPTION_LABEL,
  MAX_EXCEPTIONS,
} from "@rechop/server/modules/locations/constants";
import {
  isoDay,
  localNow,
} from "@rechop/server/modules/locations/opening-hours";
import { Button } from "@rechop/ui/components/button";
import { Calendar } from "@rechop/ui/components/calendar";
import { FieldError } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@rechop/ui/components/popover";
import { Switch } from "@rechop/ui/components/switch";
import { CalendarIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { m } from "../../../../../paraglide/messages";
import type { PeriodDraft } from "./location-draft";
import { formatPeriod } from "./opening-status";
import { RangesInput } from "./week-field";

const DEFAULT_RANGES = [{ opens: "10:00", closes: "16:00" }];
const NEW_PERIOD: PeriodDraft = {
  startsOn: "",
  endsOn: "",
  label: "",
  ranges: [],
};

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (date: Date) => isoDay(new Date(date.getTime()));

function PeriodPicker({
  invalid,
  onChange,
  timeZone,
  value,
}: {
  invalid: boolean;
  onChange: (period: Pick<PeriodDraft, "endsOn" | "startsOn">) => void;
  timeZone: string;
  value: PeriodDraft;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<Date | null>(null);
  const chosen = value.startsOn
    ? { from: dateOf(value.startsOn), to: dateOf(value.endsOn) }
    : undefined;
  return (
    <Popover
      onOpenChange={(next) => {
        setFrom(null);
        setOpen(next);
      }}
      open={open}
    >
      <PopoverTrigger
        render={
          <Button
            aria-invalid={invalid}
            className="w-44 justify-start font-normal tabular-nums"
            type="button"
            variant="outline"
          />
        }
      >
        <CalendarIcon data-icon="inline-start" />
        {value.startsOn ? (
          formatPeriod(value)
        ) : (
          <span className="text-muted-foreground">
            {m.locations_pick_dates()}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        <Calendar
          className="p-3 [--cell-size:--spacing(8)]"
          defaultMonth={chosen?.from}
          disabled={{
            before: dateOf(localNow(timeZone, new Date()).date),
          }}
          mode="range"
          onSelect={(_, day) => {
            if (!from) {
              setFrom(day);
              onChange({ startsOn: dayOf(day), endsOn: dayOf(day) });
              return;
            }
            const [first = day, last = day] = [from, day].toSorted(
              (a, b) => a.getTime() - b.getTime(),
            );
            onChange({ startsOn: dayOf(first), endsOn: dayOf(last) });
            setFrom(null);
            setOpen(false);
          }}
          selected={chosen}
          timeZone="UTC"
          weekStartsOn={1}
        />
        <div className="text-muted-foreground flex items-center justify-between gap-3 border-t p-2 pl-3 text-xs">
          {from ? m.locations_pick_last() : m.locations_pick_first()}
          <Button
            onClick={() => setOpen(false)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {from ? m.locations_only_this_day() : m.locations_done()}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function SpecialDatesField({
  onChange,
  problemOf,
  timeZone,
  value,
}: {
  onChange: (periods: PeriodDraft[]) => void;
  problemOf: (index: number) => string | undefined;
  timeZone: string;
  value: PeriodDraft[];
}) {
  return (
    <div className="grid justify-items-start gap-3">
      {value.length ? (
        <ul className="w-full divide-y">
          {value.map((period, index) => {
            const problem = problemOf(index);
            const name = period.startsOn
              ? formatPeriod(period)
              : m.locations_date_new();
            const set = (edit: Partial<PeriodDraft>) =>
              onChange(value.with(index, { ...period, ...edit }));
            return (
              <li
                className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3 first:pt-0"
                id={`exceptions[${index}]`}
                key={period.id ?? `new-${index}`}
                tabIndex={-1}
              >
                <PeriodPicker
                  invalid={Boolean(problem)}
                  onChange={set}
                  timeZone={timeZone}
                  value={period}
                />
                <Input
                  aria-label={m.locations_note_of({ date: name })}
                  autoComplete="off"
                  className="min-w-40 flex-1"
                  maxLength={MAX_EXCEPTION_LABEL}
                  onChange={(e) => set({ label: e.target.value })}
                  placeholder={m.locations_note_placeholder()}
                  value={period.label}
                />
                <Button
                  aria-label={m.locations_remove_date({ date: name })}
                  onClick={() => onChange(value.toSpliced(index, 1))}
                  size="icon-sm"
                  title={m.common_remove()}
                  type="button"
                  variant="ghost"
                >
                  <Trash2Icon />
                </Button>
                <div className="flex basis-full flex-wrap items-start gap-x-4 gap-y-2">
                  <Label
                    className="h-8 gap-3 font-normal"
                    htmlFor={`exceptions[${index}].open`}
                  >
                    <Switch
                      aria-label={m.locations_open_on({ day: name })}
                      checked={period.ranges.length > 0}
                      id={`exceptions[${index}].open`}
                      onCheckedChange={(open) =>
                        set({ ranges: open ? DEFAULT_RANGES : [] })
                      }
                    />
                    {period.ranges.length
                      ? m.locations_open()
                      : m.locations_closed()}
                  </Label>
                  {period.ranges.length ? (
                    <RangesInput
                      invalid={Boolean(problem)}
                      label={name}
                      onChange={(ranges) => set({ ranges })}
                      value={period.ranges}
                    />
                  ) : null}
                </div>
                {problem ? (
                  <FieldError className="basis-full">{problem}</FieldError>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <Button
        disabled={value.length >= MAX_EXCEPTIONS}
        onClick={() => onChange([...value, NEW_PERIOD])}
        size="sm"
        type="button"
        variant="outline"
      >
        <PlusIcon data-icon="inline-start" />
        {m.locations_add_date()}
      </Button>
    </div>
  );
}
