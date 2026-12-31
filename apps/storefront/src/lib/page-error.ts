import type { Problem } from "@rechop/sdk";

const UNREACHED = new Set(["NETWORK_ERROR", "UNEXPECTED_ANSWER"]);

export const pageError = (problem: Problem) =>
  problem.status >= 400 && !UNREACHED.has(problem.code)
    ? new Response(problem.detail, { status: problem.status })
    : new Error(`${problem.code}: ${problem.detail}`);
