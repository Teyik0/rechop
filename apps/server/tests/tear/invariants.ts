import { assert, fail } from "@anomaly/tear/mbt";

import { testDb } from "./harness";

const { allDrifts } = await import("../utils/drift");

const driftRows = async () =>
  Object.entries(await allDrifts(testDb)).map(
    ([name, rows]) => [name, rows.map((row) => JSON.stringify(row))] as const,
  );

/**
 * The drifts already in the shared database: earlier trials, and the shrinker's,
 * may have left some. Take it at the end of open, keep it on the app.
 */
export const driftBaseline = async (): Promise<DriftBaseline> =>
  new Map(
    (await driftRows()).map(([name, rows]) => [name, new Set(rows)] as const),
  );
export type DriftBaseline = ReadonlyMap<string, ReadonlySet<string>>;

/** The drifts this trial made, by name: its first rows, as JSON. Read it in observe. */
export const readDrifts = async (baseline: DriftBaseline) => {
  const found: Record<string, string> = {};
  for (const [name, rows] of await driftRows()) {
    const made = rows.filter((row) => !baseline.get(name)?.has(row));
    if (made.length) {
      found[name] = `[${made.slice(0, 3).join(",")}]`;
    }
  }
  return found;
};

/** Fails on the first drift, named `drift-<name>`. Call it in check, every step. */
export const assertNoDrift = (drifts: Readonly<Record<string, string>>) => {
  for (const [name, rows] of Object.entries(drifts)) {
    fail(`drift-${name}`, rows);
  }
};

/** The `code` of an Eden error, null without one. */
export const codeOf = (error: { value: unknown } | null): string | null => {
  const value = error?.value;
  return typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string"
    ? value.code
    : null;
};

export interface Outcome {
  code: string | null;
  /** null: the call sent nothing, such as Stripe sending no event. */
  status: number | null;
}

/** Concurrent copies of one write: exactly one succeeds, every other is refused as `loser`. */
export const assertOneWinner = (
  outcomes: readonly Outcome[],
  loser: Outcome,
  name: string,
) => {
  const won = outcomes.filter(({ status }) => status !== null && status < 300);
  assert(
    won.length === 1 &&
      outcomes.every(
        (one) =>
          won.includes(one) ||
          (one.status === loser.status && one.code === loser.code),
      ),
    name,
    JSON.stringify(outcomes),
  );
};
