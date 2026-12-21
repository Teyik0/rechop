import { assert, fail } from "@anomaly/tear/mbt";

import { testDb } from "./harness";

const { allDrifts } = await import("../utils/drift");

const driftRows = async () =>
  Object.entries(await allDrifts(testDb)).map(
    ([name, rows]) => [name, rows.map((row) => JSON.stringify(row))] as const,
  );

export const driftBaseline = async (): Promise<DriftBaseline> =>
  new Map(
    (await driftRows()).map(([name, rows]) => [name, new Set(rows)] as const),
  );
export type DriftBaseline = ReadonlyMap<string, ReadonlySet<string>>;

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

export const assertNoDrift = (drifts: Readonly<Record<string, string>>) => {
  for (const [name, rows] of Object.entries(drifts)) {
    fail(`drift-${name}`, rows);
  }
};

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
  status: number | null;
}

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
