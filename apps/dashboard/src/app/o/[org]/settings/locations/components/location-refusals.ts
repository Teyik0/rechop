import { toast } from "sonner";

import {
  problemLines,
  toastProblem,
} from "../../../../../../components/toaster";
import type { Problem } from "../../../../../../lib/refusals";
import { LOCATION_TITLES } from "../constants";

export const toastRefusal = (problem: Problem) => {
  const title = LOCATION_TITLES[problem.code ?? ""];
  if (title) {
    toast.error(title(), { description: problemLines(problem).join(" ") });
  } else {
    toastProblem(problem);
  }
};
