import { FRENCH_VAT, VAT_AREA } from "./constants";

interface Place {
  country: string;
  postalCode?: string;
}

export const inVatArea = ({ country, postalCode = "" }: Place) => {
  const code =
    country === "GB"
      ? postalCode.trim().toUpperCase()
      : postalCode.replaceAll(/\D/gu, "");
  return VAT_AREA.get(country)?.test(code) ?? false;
};

export const paysFrenchVat = (place: Place) =>
  FRENCH_VAT.includes(place.country) && inVatArea(place);
