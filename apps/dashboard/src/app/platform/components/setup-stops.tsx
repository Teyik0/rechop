import { SETUP_STEPS } from "@rechop/server/modules/platform/constants";
import type * as PlatformModel from "@rechop/server/modules/platform/model";

import { Panel } from "../../../components/panel";
import { formatCount } from "../../../lib/format";
import { STEPS } from "../constants";

const NAMED = 3;

export function SetupStops({
  merchants,
  onStep,
  step: current,
}: {
  merchants: PlatformModel.merchant[];
  onStep: (step: PlatformModel.setupStep | undefined) => void;
  step: PlatformModel.setupStep | undefined;
}) {
  const stopped = merchants.filter(({ missing }) => missing.length > 0);
  const stops = SETUP_STEPS.map((step) => ({
    step,
    waiting: stopped.filter(({ missing }) => missing[0] === step),
  }));
  const most = Math.max(...stops.map(({ waiting }) => waiting.length));

  return (
    <Panel
      action={
        <span className="text-muted-foreground text-sm">
          {stopped.length === 1
            ? "1 merchant cannot sell yet"
            : `${formatCount(stopped.length)} merchants cannot sell yet`}
        </span>
      }
      className="hidden sm:block"
      title="Where Setups Stop"
    >
      <div className="bg-border grid grid-cols-3 gap-px lg:grid-cols-6">
        {stops.map(({ waiting, step }) => (
          <button
            aria-pressed={current === step}
            className="bg-card hover:bg-muted focus-visible:ring-ring aria-pressed:ring-primary flex min-h-28 cursor-pointer flex-col items-stretch px-4 py-3.5 text-left -outline-offset-2 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset disabled:pointer-events-none aria-pressed:ring-2 aria-pressed:ring-inset"
            disabled={waiting.length === 0 && current !== step}
            key={step}
            onClick={() => onStep(current === step ? undefined : step)}
            type="button"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              {STEPS[step].short}
              {most > 1 && waiting.length === most ? (
                <span
                  aria-hidden="true"
                  className="bg-primary size-1.5 rounded-full"
                />
              ) : null}
            </span>
            <span
              className={`text-2xl font-semibold tracking-tight tabular-nums ${waiting.length ? "" : "text-muted-foreground"}`}
            >
              {formatCount(waiting.length)}
            </span>
            <span className="text-muted-foreground text-xs">
              {waiting.slice(0, NAMED).map(({ id, name }) => (
                <span className="block truncate" key={id}>
                  {name}
                </span>
              ))}
              {waiting.length > NAMED
                ? `and ${formatCount(waiting.length - NAMED)} more`
                : null}
              {waiting.length === 0 ? "Nobody" : null}
            </span>
          </button>
        ))}
      </div>
    </Panel>
  );
}
