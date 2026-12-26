import type * as LegalModel from "../../legal/model";
import type { taxRate } from "../../products/model";
import { FRENCH_VAT, VAT_AREA } from "../constants";
import { PickupVatNotComputed } from "../errors";
import type * as OrderModel from "../model";
import { allocate } from "./bundles";

type VatPayer = Pick<LegalModel.publicSeller, "vatExempt">;

interface Shipped {
  country: string;
  pickupId?: undefined;
  postalCode?: string;
}

interface Collected {
  country: string;
  pickupId: string;
  postalCode: string;
}

export type Place = Shipped | Collected;

const inVatArea = ({ country, postalCode = "" }: Place) => {
  const code =
    country === "GB"
      ? postalCode.trim().toUpperCase()
      : postalCode.replaceAll(/\D/gu, "");
  return VAT_AREA.get(country)?.test(code) ?? false;
};

export function taxSchemeOf(
  seller: VatPayer,
  place: Shipped,
): OrderModel.taxScheme;
export function taxSchemeOf(
  seller: VatPayer,
  place: Shipped | Collected,
): OrderModel.taxScheme | PickupVatNotComputed;
export function taxSchemeOf(
  { vatExempt }: VatPayer,
  place: Shipped | Collected,
) {
  if (vatExempt) {
    return "FRANCHISE";
  }
  if (place.pickupId === undefined) {
    return inVatArea(place) ? "DOMESTIC" : "EXPORT";
  }
  return FRENCH_VAT.includes(place.country) && inVatArea(place)
    ? "DOMESTIC"
    : new PickupVatNotComputed(place.pickupId);
}

interface Taxed {
  allocatedAmount?: number | null;
  discountAmount?: number | null;
  taxRate?: taxRate | 0 | null;
  totalPrice: number;
}

const taxIn = (gross: number, rate: number) =>
  Math.round((gross * rate) / (10_000 + rate));

export function taxesOf(
  rows: Taxed[],
  shippingAmount: number,
): OrderModel.taxes {
  const paid = new Map<taxRate, number>();
  for (const row of rows) {
    if (row.taxRate) {
      const amount =
        (row.allocatedAmount ?? row.totalPrice) - (row.discountAmount ?? 0);
      paid.set(row.taxRate, (paid.get(row.taxRate) ?? 0) + amount);
    }
  }
  const rates = [...paid].toSorted(([a], [b]) => a - b);
  const shipping = allocate(
    shippingAmount,
    rates.map(([rate, amount]) => amount - taxIn(amount, rate)),
  );
  return rates.flatMap(([rate, amount], index) => {
    const gross = amount + (shipping[index] ?? 0);
    const taxAmount = taxIn(gross, rate);
    return gross
      ? [{ taxRate: rate, netAmount: gross - taxAmount, taxAmount }]
      : [];
  });
}

export const taxTotal = (taxes: OrderModel.taxes) =>
  taxes.reduce((sum, { taxAmount }) => sum + taxAmount, 0);
