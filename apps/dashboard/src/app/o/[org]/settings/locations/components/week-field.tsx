import {
  MAX_DAY_RANGES,
  WEEKDAYS,
} from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import { FieldError } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { Switch } from "@rechop/ui/components/switch";
import { CopyIcon, PlusIcon, XIcon } from "lucide-react";

import { m } from "../../../../../../paraglide/messages";
import type { Week, Weekday } from "./location-draft";
import { dayName, dayTitle } from "./location-draft";

type Range = LocationModel.range;

const HOUR = 60;
const LAST_START = 23 * HOUR;
const DEFAULT_RANGE: Range = { opens: "09:00", closes: "18:00" };

const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * HOUR + Number(time.slice(3));
const timeAt = (minutes: number) =>
  `${String(Math.floor(minutes / HOUR)).padStart(2, "0")}:${String(minutes % HOUR).padStart(2, "0")}`;

function rangeAfter(ranges: Range[]): Range {
  const last = ranges.at(-1);
  if (!last?.closes) {
    return DEFAULT_RANGE;
  }
  const opens = Math.min(minutesOf(last.closes) + HOUR, LAST_START);
  return {
    opens: timeAt(opens),
    closes: timeAt(Math.min(opens + 4 * HOUR, 24 * HOUR)),
  };
}

const TIME_INPUT =
  "w-24 tabular-nums dark:scheme-dark [&::-webkit-calendar-picker-indicator]:hidden";

export function RangesInput({
  className = "",
  invalid,
  label,
  onChange,
  value,
}: {
  className?: string;
  invalid: boolean;
  label: string;
  onChange: (ranges: Range[]) => void;
  value: Range[];
}) {
  return (
    <div className={`grid gap-2 ${className}`}>
      {value.map((range, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a range has no id, and its hours change while they are typed
        <div className="flex items-center gap-1.5" key={index}>
          <Input
            aria-invalid={invalid}
            aria-label={m.locations_range_opens({ day: label })}
            className={TIME_INPUT}
            onChange={(e) =>
              onChange(value.with(index, { ...range, opens: e.target.value }))
            }
            type="time"
            value={range.opens}
          />
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <Input
            aria-invalid={invalid}
            aria-label={m.locations_range_closes({ day: label })}
            className={TIME_INPUT}
            onChange={(e) =>
              onChange(
                value.with(index, {
                  ...range,
                  closes: e.target.value === "00:00" ? "24:00" : e.target.value,
                }),
              )
            }
            type="time"
            value={range.closes === "24:00" ? "00:00" : range.closes}
          />
          {value.length > 1 ? (
            <Button
              aria-label={m.locations_range_remove({
                closes: range.closes,
                day: label,
                opens: range.opens,
              })}
              onClick={() => onChange(value.toSpliced(index, 1))}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <XIcon />
            </Button>
          ) : null}
          {index === value.length - 1 && value.length < MAX_DAY_RANGES ? (
            <Button
              aria-label={m.locations_range_add_to({ day: label })}
              onClick={() => onChange([...value, rangeAfter(value)])}
              size="icon-sm"
              title={m.locations_range_add()}
              type="button"
              variant="ghost"
            >
              <PlusIcon />
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function CopyDay({
  day,
  onCopy,
}: {
  day: Weekday;
  onCopy: (days: readonly Weekday[]) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={m.locations_copy_day({ day: dayName(day) })}
            className="order-2 ml-auto sm:order-3"
            size="icon-sm"
            title={m.locations_copy_days()}
            type="button"
            variant="ghost"
          />
        }
      >
        <CopyIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => onCopy(WEEKDAYS.slice(0, 5))}>
          {m.locations_copy_weekdays()}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCopy(WEEKDAYS)}>
          {m.locations_copy_every_day()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function WeekField({
  onChange,
  problemOf,
  value,
}: {
  onChange: (week: Week) => void;
  problemOf: (day: Weekday) => string | undefined;
  value: Week;
}) {
  return (
    <ul className="divide-y">
      {WEEKDAYS.map((day) => {
        const ranges = value[day];
        const problem = problemOf(day);
        const set = (next: Range[]) => onChange({ ...value, [day]: next });
        return (
          <li
            className="flex min-h-12 flex-wrap items-start gap-x-4 gap-y-2 py-2"
            id={`week.${day}`}
            key={day}
            tabIndex={-1}
          >
            <Label
              className="h-8 w-32 gap-3 font-normal"
              htmlFor={`week.${day}.open`}
            >
              <Switch
                aria-label={m.locations_open_on({ day: dayName(day) })}
                checked={ranges.length > 0}
                id={`week.${day}.open`}
                onCheckedChange={(open) => set(open ? [DEFAULT_RANGE] : [])}
              />
              {dayTitle(day)}
            </Label>
            {ranges.length ? (
              <RangesInput
                className="order-3 basis-full sm:order-2 sm:basis-auto"
                invalid={Boolean(problem)}
                label={dayTitle(day)}
                onChange={set}
                value={ranges}
              />
            ) : (
              <span className="text-muted-foreground flex h-8 items-center text-sm">
                {m.locations_closed()}
              </span>
            )}
            <CopyDay
              day={day}
              onCopy={(days) =>
                onChange({
                  ...value,
                  ...Object.fromEntries(days.map((other) => [other, ranges])),
                })
              }
            />
            {problem ? (
              <FieldError className="order-4 basis-full">{problem}</FieldError>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
