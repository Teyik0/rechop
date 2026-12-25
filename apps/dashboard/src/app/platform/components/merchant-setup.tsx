import { SETUP_STEPS } from "@rechop/server/modules/platform/constants";
import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { CheckIcon } from "lucide-react";

import { Panel } from "../../../components/panel";
import { STEPS } from "../constants";

export function MerchantSetup({
  missing,
}: {
  missing: PlatformModel.setupStep[];
}) {
  const [next] = missing;
  return (
    <Panel
      action={
        <span className="text-muted-foreground text-sm tabular-nums">
          {SETUP_STEPS.length - missing.length} of {SETUP_STEPS.length}
        </span>
      }
      title="Setup"
    >
      <ol className="divide-y">
        {SETUP_STEPS.map((step) => (
          <Step
            done={!missing.includes(step)}
            key={step}
            next={step === next}
            step={step}
          />
        ))}
      </ol>
    </Panel>
  );
}

const statusOf = (done: boolean, next: boolean) => {
  if (done) {
    return "Done";
  }
  return next ? "Next step" : "To do";
};

function Step({
  done,
  next,
  step,
}: {
  done: boolean;
  next: boolean;
  step: PlatformModel.setupStep;
}) {
  return (
    <li
      className={`flex items-center gap-3.5 px-4 py-2.5 ${next ? "bg-primary/10" : ""}`}
    >
      <span
        aria-hidden="true"
        className={`grid size-5.5 shrink-0 place-items-center rounded-full border ${done ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground"}`}
      >
        {done ? <CheckIcon className="size-3.5" /> : null}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className={next ? "font-semibold" : ""}>{STEPS[step].title}</p>
        <p className="text-muted-foreground text-xs">{STEPS[step].hint}</p>
      </div>
      <span
        className={`shrink-0 text-sm ${next ? "font-semibold" : "text-muted-foreground"}`}
      >
        {statusOf(done, next)}
      </span>
    </li>
  );
}
