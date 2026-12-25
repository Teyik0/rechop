import type { legalTextResult } from "../../legal-texts/model";
import type * as SellerModel from "../model";

export const publicSeller = (seller: SellerModel.seller | undefined) => {
  if (!seller) {
    return null;
  }
  const { id: _, version: __, createdAt: ___, ...shown } = seller;
  return shown;
};

export const isSame = (seller: SellerModel.seller, body: SellerModel.putBody) =>
  Bun.deepEquals(publicSeller(seller), body);

export const publicText = (text: legalTextResult | undefined) => {
  if (!text) {
    return null;
  }
  const { kind: _, locale: __, ...shown } = text;
  return shown;
};
