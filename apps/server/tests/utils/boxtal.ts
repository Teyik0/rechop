import type { BoxtalKeys, BoxtalPoint } from "@rechop/server/lib/boxtal";

const SEARCH =
  "https://api.boxtal.build/shipping/v3.2/parcel-point-by-network?";

export const OUTAGE_POSTAL_CODE = "50300";
export const SILENT_POSTAL_CODE = "50400";
export const EMPTY_POSTAL_CODE = "99999";
export const PARTIAL_POSTAL_CODE = "69009";

export const near = {
  postalCode: "69002",
  city: "Lyon",
  street: "8 rue Mercière",
};

const accounts = new Map<string, string>();

export const boxtalAccount = (): BoxtalKeys => {
  const keys = {
    accessKey: `access-${crypto.randomUUID()}`,
    secretKey: `secret-${crypto.randomUUID()}`,
  };
  accounts.set(keys.accessKey, keys.secretKey);
  return keys;
};

export const revoke = ({ accessKey }: BoxtalKeys) => accounts.delete(accessKey);

export const beforeSearch = new Map<string, () => Promise<unknown>>();

export const down = new Set<string>([OUTAGE_POSTAL_CODE]);

export const searches: { accessKey: string; query: URLSearchParams }[] = [];

const allWeek = (ranges: { closingTime: string; openingTime: string }[]) => ({
  MONDAY: ranges,
  TUESDAY: ranges,
  WEDNESDAY: ranges,
  THURSDAY: ranges,
  FRIDAY: ranges,
  SATURDAY: ranges,
});

const pointAt = (
  postalCode: string,
  distance: number,
  point: Pick<BoxtalPoint["parcelPoint"], "code" | "name" | "openingDays"> & {
    network: string;
    street: string;
  },
): BoxtalPoint => ({
  distanceFromSearchLocation: distance,
  parcelPoint: {
    code: point.code,
    name: point.name,
    compatibleNetworks: [point.network],
    location: {
      street: point.street,
      city: "LYON",
      postalCode,
      countryIsoCode: "FR",
      position: { latitude: 45.7601, longitude: 4.8335 },
    },
    openingDays: point.openingDays,
  },
});

const CHRONOPOST = "CHRP_SHOP_ONLY_NETWORK";
const MONDIAL_RELAY = "MONR_NETWORK";

export const LOCKER = "012345";
export const TOBACCO = "3654X";

const fullPoints = (postalCode: string) => [
  pointAt(postalCode, 812.4, {
    network: CHRONOPOST,
    code: TOBACCO,
    name: "TABAC DES CELESTINS",
    street: "3 RUE GASPARIN",
    openingDays: allWeek([
      { openingTime: "14:00", closingTime: "19:00" },
      { openingTime: "08:00", closingTime: "12:30" },
    ]),
  }),
  pointAt(postalCode, 120.6, {
    network: MONDIAL_RELAY,
    code: LOCKER,
    name: "LOCKER 24/7 BELLECOUR",
    street: "14 PLACE BELLECOUR",
    openingDays: {
      ...allWeek([
        { openingTime: "00:01", closingTime: "12:00" },
        { openingTime: "12:00", closingTime: "23:59" },
      ]),
      SUNDAY: [{ openingTime: "00:01", closingTime: "23:59" }],
    },
  }),
];

const partialPoints = (postalCode: string): BoxtalPoint[] =>
  fullPoints(postalCode).flatMap((point) => {
    const { parcelPoint } = point;
    if (parcelPoint.code === TOBACCO) {
      return [{ ...point, parcelPoint: { ...parcelPoint, openingDays: null } }];
    }
    const { location } = parcelPoint;
    const described = [
      { location: null },
      { location: { ...location, position: null } },
      { compatibleNetworks: null },
      { name: null },
      { openingDays: { MONDAY: [{ openingTime: null, closingTime: null }] } },
    ].map((wrong) => ({ ...point, parcelPoint: { ...parcelPoint, ...wrong } }));
    return [
      ...described,
      { ...point, distanceFromSearchLocation: null },
      { ...point, parcelPoint: null },
    ] as unknown as BoxtalPoint[];
  });

const pointsAt = (postalCode: string) =>
  postalCode === PARTIAL_POSTAL_CODE
    ? partialPoints(postalCode)
    : fullPoints(postalCode);

const keysOf = (init?: RequestInit) => {
  const [accessKey = "", secretKey = ""] = Buffer.from(
    new Headers(init?.headers).get("authorization")?.replace("Basic ", "") ??
      "",
    "base64",
  )
    .toString()
    .split(":");
  return { accessKey, secretKey };
};

const refusal = (
  { accessKey, secretKey }: BoxtalKeys,
  query: URLSearchParams,
) => {
  if (!secretKey || accounts.get(accessKey) !== secretKey) {
    return 401;
  }
  if (down.has(accessKey) || down.has(query.get("postalCode") ?? "")) {
    return 502;
  }
  return query.get("countryIsoCode") === "FR" && query.get("postalCode")
    ? undefined
    : 400;
};

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(SEARCH)) {
      return await realFetch(input, init);
    }
    const query = new URL(url).searchParams;
    const postalCode = query.get("postalCode") ?? "";
    const keys = keysOf(init);
    searches.push({ accessKey: keys.accessKey, query });
    await beforeSearch.get(keys.accessKey)?.();
    await beforeSearch.get(postalCode)?.();
    const refused = refusal(keys, query);
    if (refused) {
      return new Response("<html>refused</html>", { status: refused });
    }
    if (postalCode === SILENT_POSTAL_CODE) {
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      });
    }
    const networks = query.getAll("searchNetworks");
    return Response.json({
      status: 200,
      content:
        postalCode === EMPTY_POSTAL_CODE
          ? []
          : pointsAt(postalCode).filter(
              ({ parcelPoint }) =>
                parcelPoint?.compatibleNetworks?.some((one) =>
                  networks.includes(one),
                ) ?? true,
            ),
    });
  },
  realFetch,
);
