import type { legalTextResult } from "../../legal-texts/model";
import type * as SellerModel from "../model";

export const publicSeller = (seller: SellerModel.seller | undefined) => {
  if (!seller) {
    return null;
  }
  const { version: _, ...shown } = seller;
  return shown;
};

export const publicText = (text: legalTextResult | undefined) => {
  if (!text) {
    return null;
  }
  const { kind: _, locale: __, ...shown } = text;
  return shown;
};
