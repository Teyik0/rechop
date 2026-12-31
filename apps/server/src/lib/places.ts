import { useLogger } from "@rechop/server/plugins/logger.plugin";

import { env } from "./env";

const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "route"];

interface Component {
  longText?: string;
  shortText?: string;
  types?: string[];
}

async function call<T>(path: string, fields: string, body?: object) {
  if (!env.GOOGLE_ADDRESS_KEY) {
    return null;
  }
  const log = useLogger();
  try {
    const response = await fetch(`https://places.googleapis.com/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": env.GOOGLE_ADDRESS_KEY,
        "x-goog-fieldmask": fields,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      log.warn("Places refused", { places: { status: response.status } });
      return null;
    }
    return (await response.json()) as T;
  } catch (error) {
    log.warn("Places failed", {
      places: { error: error instanceof Error ? error.message : String(error) },
    });
    return null;
  }
}

const streetOf = (
  number: string,
  { longText: route, shortText: abbreviated }: Component,
  written: string,
) => {
  if (!route) {
    return "";
  }
  const routeFirst = [route, abbreviated].some((name) => {
    const at = name ? written.indexOf(name) : -1;
    return at !== -1 && at < written.indexOf(number);
  });
  return (routeFirst ? [route, number] : [number, route])
    .filter(Boolean)
    .join(" ");
};

export const places = {
  async suggest({
    country,
    input,
    language,
    session,
  }: {
    country: string;
    input: string;
    language: string;
    session: string;
  }) {
    const found = await call<{
      suggestions?: {
        placePrediction?: {
          placeId: string;
          structuredFormat: {
            mainText: { text: string };
            secondaryText?: { text: string };
          };
        };
      }[];
    }>(
      "places:autocomplete",
      "suggestions.placePrediction(placeId,structuredFormat(mainText.text,secondaryText.text))",
      {
        input,
        languageCode: language,
        regionCode: country,
        includedRegionCodes: [country],
        includedPrimaryTypes: ADDRESS_TYPES,
        sessionToken: session,
      },
    );
    return (found?.suggestions ?? []).flatMap(({ placePrediction }) =>
      placePrediction
        ? [
            {
              id: placePrediction.placeId,
              main: placePrediction.structuredFormat.mainText.text,
              secondary:
                placePrediction.structuredFormat.secondaryText?.text ?? "",
            },
          ]
        : [],
    );
  },

  async read({
    placeId,
    language,
    session,
  }: {
    placeId: string;
    language: string;
    session: string;
  }) {
    const query = new URLSearchParams({
      languageCode: language,
      sessionToken: session,
    });
    const place = await call<{
      addressComponents?: Component[];
      formattedAddress?: string;
    }>(
      `places/${placeId}?${query}`,
      "addressComponents(longText,shortText,types),formattedAddress",
    );
    if (!place) {
      return null;
    }
    const component = (type: string): Component =>
      place.addressComponents?.find(({ types }) => types?.includes(type)) ?? {};
    const part = (type: string) => component(type).longText ?? "";
    return {
      line1: streetOf(
        part("street_number"),
        component("route"),
        place.formattedAddress ?? "",
      ),
      postalCode: part("postal_code"),
      city: part("locality") || part("postal_town"),
      region: part("administrative_area_level_1"),
    };
  },
};
