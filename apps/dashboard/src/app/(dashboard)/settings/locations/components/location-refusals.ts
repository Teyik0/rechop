import { toast } from "sonner";

import { toastProblem } from "../../../../../components/toaster";
import { formatList } from "../../../../../lib/format";
import { LOCATION_REFUSALS } from "../constants";

const refusalOf = (problem: unknown) => {
  const code =
    typeof problem === "object" && problem !== null && "code" in problem
      ? problem.code
      : undefined;
  return typeof code === "string" && Object.hasOwn(LOCATION_REFUSALS, code)
    ? LOCATION_REFUSALS[code as keyof typeof LOCATION_REFUSALS]
    : undefined;
};

const storesOf = (problem: unknown) =>
  typeof problem === "object" &&
  problem !== null &&
  "stores" in problem &&
  Array.isArray(problem.stores)
    ? `${formatList(problem.stores.map(String))}: `
    : "";

export const toastRefusal = (problem: Parameters<typeof toastProblem>[0]) => {
  const refusal = refusalOf(problem);
  if (!refusal) {
    toastProblem(problem);
    return;
  }
  const [title, description] = refusal;
  toast.error(title, { description: `${storesOf(problem)}${description}` });
};
