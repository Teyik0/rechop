import { DEMO_SIREN } from "../constants";
import type * as SellerModel from "../model";

export const sellerEmail = (
  seller: Pick<SellerModel.seller, "email" | "siren"> | null | undefined,
) => (seller && seller.siren !== DEMO_SIREN ? seller.email : null);
