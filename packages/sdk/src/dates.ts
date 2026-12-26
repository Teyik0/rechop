export type DatePath = readonly (string | 0)[];

const reviveAt = (holder: unknown, path: DatePath, from: number): unknown => {
  if (from === path.length) {
    return typeof holder === "string" ? new Date(holder) : holder;
  }
  const segment = path[from];
  if (segment === 0) {
    if (Array.isArray(holder)) {
      for (const [index, item] of holder.entries()) {
        holder[index] = reviveAt(item, path, from + 1);
      }
    }
    return holder;
  }
  if (
    holder &&
    typeof holder === "object" &&
    segment !== undefined &&
    segment in holder
  ) {
    const record = holder as Record<string, unknown>;
    record[segment] = reviveAt(record[segment], path, from + 1);
  }
  return holder;
};

export const reviveDates = <Value>(
  value: Value,
  paths: readonly DatePath[] | undefined,
): Value => {
  for (const path of paths ?? []) {
    reviveAt(value, path, 0);
  }
  return value;
};
