import { country } from "@rechop/server/modules/stores/model";
import { t } from "elysia";

import { m } from "../../../../../paraglide/messages";

export const paymentFormTool = {
  name: "fill_payment_account_form",
  starter: {
    label: m.chat_start_payment,
    prompt: m.chat_start_payment_prompt,
  },
  description:
    "Fill the form open in the dashboard that opens the merchant's Stripe account, the first one or the one that replaces a rejected or disconnected account. It opens nothing: the user reviews the country, then clicks the button, and Stripe asks for the rest on its own pages. country is where the business is registered, not where it ships: send it only when the user says where their business is, never guess it from the language they write in. It cannot change once the account is open.",
  schema: t.Object({ country }, { additionalProperties: false }),
};
