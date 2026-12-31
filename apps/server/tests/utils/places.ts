const PLACES = "https://places.googleapis.com/v1/";

export const PLACES_OUTAGE = "outage";
export const PLACES_UNREACHABLE = "unreachable";

interface Search {
  includedRegionCodes: string[];
  input: string;
  languageCode: string;
  sessionToken: string;
}

const component = (longText: string, ...types: string[]) => ({
  longText,
  types,
});

const ADDRESSES: Record<string, object> = {
  "lyon-12": {
    formattedAddress: "12 Rue Mercière, 69002 Lyon, France",
    addressComponents: [
      component("12", "street_number"),
      component("Rue Mercière", "route"),
      component("Lyon", "locality", "political"),
      component(
        "Auvergne-Rhône-Alpes",
        "administrative_area_level_1",
        "political",
      ),
      component("69002", "postal_code"),
    ],
  },
  "paris-12": {
    formattedAddress: "12 R. des Martyrs, 75009 Paris, France",
    addressComponents: [
      component("12", "street_number"),
      {
        ...component("Rue des Martyrs", "route"),
        shortText: "R. des Martyrs",
      },
      component("Paris", "locality", "political"),
      component("75009", "postal_code"),
    ],
  },
  "berlin-5": {
    formattedAddress: "Hauptstr. 5, 10827 Berlin, Allemagne",
    addressComponents: [
      component("5", "street_number"),
      { ...component("Hauptstraße", "route"), shortText: "Hauptstr." },
      component("Berlin", "locality", "political"),
      component("10827", "postal_code"),
    ],
  },
  "madrid-1": {
    formattedAddress: "Calle Mayor, 1, 28013 Madrid, Espagne",
    addressComponents: [
      component("1", "street_number"),
      component("Calle Mayor", "route"),
      component("Madrid", "locality", "political"),
      component("28013", "postal_code"),
    ],
  },
  hamlet: {
    formattedAddress: "Le Bourg, 23000 Saint-Sulpice, France",
    addressComponents: [component("23000", "postal_code")],
  },
};

const SUGGESTIONS: Record<string, object[]> = {
  FR: [
    {
      placePrediction: {
        placeId: "lyon-12",
        structuredFormat: {
          mainText: { text: "12 Rue Mercière" },
          secondaryText: { text: "Lyon" },
        },
      },
    },
    {
      placePrediction: {
        placeId: "hamlet",
        structuredFormat: { mainText: { text: "Le Bourg" } },
      },
    },
  ],
};

export const placesSearches: Search[] = [];
export const placesReads: URL[] = [];

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(PLACES)) {
      return await realFetch(input, init);
    }
    const headers = new Headers(init?.headers);
    if (
      headers.get("x-goog-api-key") !== Bun.env.GOOGLE_ADDRESS_KEY ||
      !headers.get("x-goog-fieldmask")
    ) {
      return new Response(null, { status: 403 });
    }
    if (init?.method === "POST") {
      const search = JSON.parse(String(init.body)) as Search;
      placesSearches.push(search);
      if (search.input === PLACES_OUTAGE) {
        return new Response(null, { status: 503 });
      }
      if (search.input === PLACES_UNREACHABLE) {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }
      const [country = ""] = search.includedRegionCodes;
      return Response.json(
        SUGGESTIONS[country] ? { suggestions: SUGGESTIONS[country] } : {},
      );
    }
    const read = new URL(url);
    placesReads.push(read);
    const address = ADDRESSES[read.pathname.split("/").at(-1) ?? ""];
    return address
      ? Response.json(address)
      : Response.json({ error: { code: 400 } }, { status: 400 });
  },
  realFetch,
);
