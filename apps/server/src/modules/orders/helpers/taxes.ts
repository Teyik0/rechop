import type { Tx } from "@rechop/server/lib/db";

import type * as LegalModel from "../../legal/model";
import { addressOf, sellingAddresses } from "../../locations/helpers/queries";
import type { taxRate } from "../../products/model";
import { PickupVatNotComputed, ShippingVatNotComputed } from "../errors";
import type * as OrderModel from "../model";
import { inVatArea, paysFrenchVat } from "../vat-area";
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

export async function taxSchemeOf(
  tx: Pick<Tx, "select">,
  storeId: string,
  { vatExempt }: VatPayer,
  place: Place,
): Promise<
  OrderModel.taxScheme | PickupVatNotComputed | ShippingVatNotComputed
> {
  if (vatExempt) {
    return "FRANCHISE";
  }
  if (place.pickupId !== undefined) {
    return paysFrenchVat(place)
      ? "DOMESTIC"
      : new PickupVatNotComputed(place.pickupId);
  }
  if (!(await sellingAddresses(tx, storeId)).every(paysFrenchVat)) {
    return new ShippingVatNotComputed();
  }
  return inVatArea(place) ? "DOMESTIC" : "EXPORT";
}

export async function leavesTaxed(tx: Pick<Tx, "select">, locationId: string) {
  const address = await addressOf(tx, locationId);
  return !address || paysFrenchVat(address);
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
