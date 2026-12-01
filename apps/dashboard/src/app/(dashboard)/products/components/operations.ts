export const compact = <T extends Record<string, unknown[]>>(operations: T) => {
  const entries = Object.entries(operations).filter(([, list]) => list.length);
  return entries.length
    ? (Object.fromEntries(entries) as Partial<T>)
    : undefined;
};
