import * as SellerModel from "@rechop/server/modules/seller/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

const closed = { additionalProperties: false };

const legalForm = t.Object(
  {
    ...SellerModel.publicSeller.properties,
    siren: SellerModel.siren,
    address: t.Partial(SellerModel.address, closed),
    mediator: t.Partial(SellerModel.mediator, closed),
  },
  closed,
);
export type LegalForm = UnwrapSchema<typeof legalForm>;

export const legalFormTool = {
  name: "fill_legal_form",
  starter: {
    label: "Fill in my legal identity",
    prompt: "Fill in my legal identity: ",
  },
  description:
    "Fill the legal identity form open in the dashboard, the business behind every store of the merchant. It does not save: the user reviews and saves it. Send only what the user gave you: never invent, guess or compute a SIREN, a VAT number, an address, a name or a mediator, and never decide for the user whether the business charges VAT. legalName goes without the legal form, which has its own field. address and mediator take only the parts to change, the others stay. The result shows what the form now holds: tell the user what is still empty and required, everything but line2, vatNumber when vatExempt is true, and packagingId; shareCapital is required for a company and null for a sole trader (EI). A business that charges VAT cannot sell yet: its stores refuse checkout.",
  schema: legalForm,
};
