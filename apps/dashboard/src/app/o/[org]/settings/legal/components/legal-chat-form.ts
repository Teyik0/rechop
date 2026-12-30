import * as LegalModel from "@rechop/server/modules/legal/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { m } from "../../../../../../paraglide/messages";

const closed = { additionalProperties: false };

const legalForm = t.Object(
  {
    ...LegalModel.identity.properties,
    siren: LegalModel.siren,
    address: t.Partial(LegalModel.address, closed),
    mediator: t.Partial(LegalModel.mediator, closed),
  },
  closed,
);
export type LegalForm = UnwrapSchema<typeof legalForm>;

export const legalFormTool = {
  name: "fill_legal_form",
  starter: {
    label: m.chat_start_legal,
    prompt: m.chat_start_legal_prompt,
  },
  description:
    "Fill the legal identity form open in the dashboard, the business behind every store of the merchant. It does not save: the user reviews and saves it. Send only what the user gave you: never invent, guess or compute a SIREN, a VAT number, an address, a name or a mediator, and never decide for the user whether the business charges VAT. legalName goes without the legal form, which has its own field. address and mediator take only the parts to change, the others stay. The result shows what the form now holds: tell the user what is still empty and required, everything but line2, vatNumber when vatExempt is true, and packagingId; shareCapital is required for a company and null for a sole trader (EI). Once a business charges VAT, each product needs its VAT rate, 20 % by default: say so when the user charges it.",
  schema: legalForm,
};
