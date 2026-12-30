import type { DatePath } from "./dates";
import { reviveDates } from "./dates";

export interface Unreached {
  code: "NETWORK_ERROR" | "TOO_MANY_REQUESTS" | "UNEXPECTED_ANSWER";
  detail: string;
  status: number;
  title: string;
}

export interface RouteDates {
  data?: readonly DatePath[];
  refused?: readonly DatePath[];
}

interface EdenAnswer<Data> {
  data: Data | null;
  error: { status: unknown; value: unknown } | null;
  response?: Response;
}

const RATE_LIMITED = 429;

const isProblem = (
  value: unknown,
): value is { status: number; title: string } =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { status?: unknown }).status === "number" &&
  typeof (value as { title?: unknown }).title === "string";

export const unexpected = (status: unknown): Unreached => {
  const code = typeof status === "number" ? status : 0;
  return code === RATE_LIMITED
    ? {
        status: code,
        code: "TOO_MANY_REQUESTS",
        title: "Too many requests",
        detail: "Too many calls from this address: try again in a few seconds.",
      }
    : {
        status: code,
        code: "UNEXPECTED_ANSWER",
        title: "Unexpected answer",
        detail: `The Rechop API answered ${code} without a problem.`,
      };
};

export const unreachable = (cause: unknown): Unreached => ({
  status: 0,
  code: "NETWORK_ERROR",
  title: "Network error",
  detail:
    cause instanceof Error
      ? cause.message
      : "The Rechop API could not be reached.",
});

export const settle = async <Data, Refused>(
  call: () => Promise<EdenAnswer<Data>>,
  dates?: RouteDates,
): Promise<
  { data: Data; error: null } | { data: null; error: Refused | Unreached }
> => {
  let answer: EdenAnswer<Data>;
  try {
    answer = await call();
  } catch (cause) {
    return { data: null, error: unreachable(cause) };
  }
  const { data, error, response } = answer;
  if (error && !response) {
    return { data: null, error: unreachable(error.value) };
  }
  if (!error) {
    return { data: reviveDates(data as Data, dates?.data), error: null };
  }
  if (!isProblem(error.value)) {
    return { data: null, error: unexpected(error.status) };
  }
  return {
    data: null,
    error: reviveDates(error.value as Refused, dates?.refused),
  };
};
