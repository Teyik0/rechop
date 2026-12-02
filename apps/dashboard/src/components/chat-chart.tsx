import type * as McpModel from "@spice-world/server/modules/mcp/model";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@spice-world/ui/components/tooltip";
import type { ComponentProps } from "react";

import { formatCount, formatPrice, formatPriceShort } from "../lib/format";

const niceCeil = (value: number) => {
  const step = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return Math.ceil(value / step) * step;
};

export function ChatChart({ title, kind, unit, points }: McpModel.chart) {
  const format = unit === "cents" ? formatPrice : formatCount;
  const short = unit === "cents" ? formatPriceShort : formatCount;
  const top = niceCeil(Math.max(...points.map(({ value }) => value)));
  const share = (value: number) => `${(value / top) * 100}%`;
  const summary = `${title}: ${points.map(({ label, value }) => `${label} ${format(value)}`).join(", ")}`;

  return (
    <figure className="flex flex-col gap-3 rounded-lg border p-3">
      <figcaption className="text-xs font-medium">{title}</figcaption>
      {kind === "ranking" ? (
        <ul aria-label={summary} className="flex flex-col gap-1.5 text-xs">
          {points.map(({ label, value }) => (
            <li
              className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-2"
              key={label}
            >
              <span className="truncate" title={label}>
                {label}
              </span>
              <span className="h-3">
                <span
                  className="bg-chart-1 block h-full min-w-0.5 rounded-r-[4px]"
                  style={{ width: share(value) }}
                />
              </span>
              <span className="text-muted-foreground tabular-nums">
                {format(value)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
          <div
            aria-hidden="true"
            className="text-muted-foreground flex h-32 flex-col justify-between text-right text-[10px] leading-none tabular-nums"
          >
            <span>{short(top)}</span>
            <span>0</span>
          </div>
          <div
            aria-label={summary}
            className="flex h-32 items-end gap-0.5 border-b bg-[linear-gradient(var(--color-border)_1px,transparent_1px)] bg-size-[100%_50%] [&:hover>*>*]:opacity-40 [&>*:hover>*]:opacity-100!"
            role="img"
          >
            {points.map(({ label, value }) => (
              <Tooltip key={label}>
                <TooltipTrigger
                  delay={0}
                  render={<div className="flex h-full flex-1 items-end" />}
                >
                  <div
                    className="bg-chart-1 min-h-0.5 w-full rounded-t-[4px] transition-opacity"
                    style={{ height: share(value) }}
                  />
                </TooltipTrigger>
                <TooltipContent className="flex-col items-start gap-0">
                  <span>{label}</span>
                  <span className="font-medium tabular-nums">
                    {format(value)}
                  </span>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="text-muted-foreground col-start-2 flex justify-between text-[10px]"
          >
            <span>{points.at(0)?.label}</span>
            <span>{points.at(-1)?.label}</span>
          </div>
        </div>
      )}
    </figure>
  );
}

export const markdownComponents = {
  table: (props: ComponentProps<"table">) => (
    <div className="my-1 overflow-x-auto rounded-lg border">
      <table className="w-full text-xs tabular-nums" {...props} />
    </div>
  ),
  th: (props: ComponentProps<"th">) => (
    <th
      className="bg-muted/60 px-2.5 py-1.5 text-left font-medium whitespace-nowrap"
      {...props}
    />
  ),
  td: (props: ComponentProps<"td">) => (
    <td
      className="border-t px-2.5 py-1.5 align-top whitespace-nowrap first:min-w-36 first:whitespace-normal"
      {...props}
    />
  ),
};
