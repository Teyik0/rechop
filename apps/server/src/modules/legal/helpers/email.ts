import { DEMO_SIREN } from "../constants";
import type * as LegalModel from "../model";

export const sellerEmail = (
  seller: Pick<LegalModel.seller, "email" | "siren"> | null | undefined,
) => (seller && seller.siren !== DEMO_SIREN ? seller.email : null);
