type Call = (...args: never[]) => Promise<{ data: unknown; error: unknown }>;

type Settled<Route extends Call> = Awaited<ReturnType<Route>>;

type QueryOf<Options> =
  NonNullable<Options> extends { query?: infer Query }
    ? NonNullable<Query>
    : never;

export interface Read<Route extends Call> {
  body: never;
  data: NonNullable<Settled<Route>["data"]>;
  query: QueryOf<Parameters<Route>[0]>;
  refused: Settled<Route>["error"] extends infer Refused
    ? Refused extends { value: infer Value }
      ? Value
      : never
    : never;
}

export interface Write<Route extends Call> extends Omit<
  Read<Route>,
  "body" | "query"
> {
  body: Parameters<Route>[0];
  query: QueryOf<Parameters<Route>[1]>;
}
