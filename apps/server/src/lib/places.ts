import { useLogger } from "@rechop/server/plugins/logger.plugin";

import { env } from "./env";

const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "route"];

interface Component {
  longText?: string;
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

const streetOf = (number: string, route: string, written: string) => {
  if (!route) {
    return "";
  }
  const parts =
    written.indexOf(route) < written.indexOf(number)
      ? [route, number]
      : [number, route];
  return parts.filter(Boolean).join(" ");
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
      "addressComponents(longText,types),formattedAddress",
    );
    if (!place) {
      return null;
    }
    const part = (type: string) =>
      place.addressComponents?.find(({ types }) => types?.includes(type))
        ?.longText ?? "";
    return {
      line1: streetOf(
        part("street_number"),
        part("route"),
        place.formattedAddress ?? "",
      ),
      postalCode: part("postal_code"),
      city: part("locality") || part("postal_town"),
      region: part("administrative_area_level_1"),
    };
  },
};
