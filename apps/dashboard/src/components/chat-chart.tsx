import type * as McpModel from "@rechop/server/modules/mcp/model";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rechop/ui/components/tooltip";
import type { ComponentProps } from "react";

import { formatCount, formatPrice, formatPriceShort } from "../lib/format";

const niceCeil = (value: number) => {
  const step = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return Math.ceil(value / step) * step;
};

const COLORS = ["bg-chart-1", "bg-chart-3", "bg-chart-4", "bg-chart-2"];

const Swatch = ({ index }: { index: number }) => (
  <span
    aria-hidden="true"
    className={`size-2 shrink-0 rounded-[2px] ${COLORS[index]}`}
  />
);

export function ChatChart({ title, kind, unit, series }: McpModel.chart) {
  const format = (value: number) =>
    unit === "count" ? formatCount(value) : formatPrice(value, unit);
  const short = (value: number) =>
    unit === "count" ? formatCount(value) : formatPriceShort(value, unit);
  const show = (value?: number) => (value === undefined ? "–" : format(value));
  const byLabel = series.map(
    ({ points }) => new Map(points.map(({ label, value }) => [label, value])),
  );
  const rows = [
    ...new Set(
      series.flatMap(({ points }) => points.map(({ label }) => label)),
    ),
  ].map((label) => ({
    label,
    values: byLabel.map((values) => values.get(label)),
  }));
  const top = niceCeil(
    Math.max(
      1,
      ...series.flatMap(({ points }) => points.map(({ value }) => value)),
    ),
  );
  const share = (value = 0) => `${(value / top) * 100}%`;
  const summary = `${title}: ${rows.map(({ label, values }) => `${label} ${values.map((value, index) => (series.length > 1 ? `${series[index]?.name} ${show(value)}` : show(value))).join(" / ")}`).join(", ")}`;

  return (
    <figure className="flex flex-col gap-3 rounded-lg border p-3">
      <figcaption className="flex flex-col gap-1.5 text-xs font-medium">
        {title}
        {series.length > 1 ? (
          <ul className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 font-normal">
            {series.map(({ name }, index) => (
              <li className="flex items-center gap-1.5" key={COLORS[index]}>
                <Swatch index={index} />
                {name}
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>
      {kind === "ranking" ? (
        <ul aria-label={summary} className="flex flex-col gap-2 text-xs">
          {rows.map(({ label, values }) => (
            <li
              className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-2"
              key={label}
            >
              <span className="truncate" title={label}>
                {label}
              </span>
              <span className="flex flex-col gap-0.5">
                {values.map((value, index) => (
                  <span
                    className={`block h-3 min-w-0.5 rounded-r-[4px] ${value === undefined ? "invisible" : COLORS[index]}`}
                    key={COLORS[index]}
                    style={{ width: share(value) }}
                  />
                ))}
              </span>
              <span className="text-muted-foreground flex flex-col gap-0.5 text-right leading-3 tabular-nums">
                {values.map((value, index) => (
                  <span key={COLORS[index]}>{show(value)}</span>
                ))}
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
            className={`flex h-32 items-end border-b bg-[linear-gradient(var(--color-border)_1px,transparent_1px)] bg-size-[100%_50%] [&:hover>*>*]:opacity-40 [&>*:hover>*]:opacity-100! ${series.length > 1 ? "gap-1.5" : "gap-0.5"}`}
            role="img"
          >
            {rows.map(({ label, values }) => (
              <Tooltip key={label}>
                <TooltipTrigger
                  delay={0}
                  render={
                    <div className="flex h-full flex-1 items-end gap-px" />
                  }
                >
                  {values.map((value, index) => (
                    <div
                      className={`min-h-0.5 flex-1 rounded-t-[4px] transition-opacity ${value === undefined ? "invisible" : COLORS[index]}`}
                      key={COLORS[index]}
                      style={{ height: share(value) }}
                    />
                  ))}
                </TooltipTrigger>
                <TooltipContent className="flex-col items-start gap-0.5">
                  <span>{label}</span>
                  {values.map((value, index) => (
                    <span
                      className="flex items-center gap-1.5 font-medium tabular-nums"
                      key={COLORS[index]}
                    >
                      {series.length > 1 ? <Swatch index={index} /> : null}
                      {show(value)}
                    </span>
                  ))}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="text-muted-foreground col-start-2 flex justify-between text-[10px]"
          >
            <span>{rows.at(0)?.label}</span>
            <span>{rows.at(-1)?.label}</span>
          </div>
        </div>
      )}
    </figure>
  );
}

const PHOTO_HOST = /\.ufs\.sh$/u;

export const markdownComponents = {
  img: ({ alt = "", src }: ComponentProps<"img">) =>
    PHOTO_HOST.test(URL.parse(src ?? "")?.hostname ?? "") ? (
      <img
        alt={alt}
        className="my-1 max-h-48 rounded-lg border"
        height={192}
        src={src}
        width={192}
      />
    ) : (
      alt
    ),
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
