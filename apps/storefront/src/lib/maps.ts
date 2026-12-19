import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const readMapsKey = createIsomorphicFn()
  .server(() => env.GOOGLE_MAPS_KEY ?? null)
  .client(() => null);

let places: Promise<google.maps.PlacesLibrary> | undefined;

async function importPlaces() {
  try {
    return await importLibrary("places");
  } catch (error) {
    places = undefined;
    throw error;
  }
}

export function loadPlaces(key: string, language: string) {
  if (!places) {
    setOptions({ key, v: "weekly", language });
    places = importPlaces();
  }
  return places;
}

export async function readAddress(
  prediction: google.maps.places.PlacePrediction,
) {
  const place = prediction.toPlace();
  await place.fetchFields({
    fields: ["addressComponents", "formattedAddress"],
  });
  const part = (type: string) =>
    place.addressComponents?.find(({ types }) => types.includes(type))
      ?.longText ?? "";
  const number = part("street_number");
  const route = part("route");
  const written = place.formattedAddress ?? "";
  const street =
    written.indexOf(route) < written.indexOf(number)
      ? [route, number]
      : [number, route];
  return {
    line1: route
      ? street.filter(Boolean).join(" ")
      : String(prediction.mainText ?? prediction.text),
    postalCode: part("postal_code"),
    city: part("locality") || part("postal_town"),
    region: part("administrative_area_level_1"),
  };
}
