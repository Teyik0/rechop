import type * as LegalModel from "../model";

export const publicSeller = (seller: LegalModel.seller | undefined) => {
  if (!seller) {
    return null;
  }
  const { id: _, version: __, createdAt: ___, ...shown } = seller;
  return shown;
};

export const isSame = (
  seller: LegalModel.seller,
  body: LegalModel.sellerBody,
) => Bun.deepEquals(publicSeller(seller), body);

export const publicText = (text: LegalModel.legalTextResult | undefined) => {
  if (!text) {
    return null;
  }
  const { kind: _, locale: __, ...shown } = text;
  return shown;
};
