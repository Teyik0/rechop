import { guest } from "@rechop/server/modules/orders/model";
import { t } from "elysia";

import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";

const { email, name } = guest.properties;

export interface Contact {
  email: string;
  name: string;
}

export const emailField = (locale: Locale, signedIn: boolean) =>
  signedIn
    ? t.String()
    : { ...email, error: m.checkout_email_error({}, { locale }) };

export const contactForm = (
  locale: Locale,
  signedIn: boolean,
  named: boolean,
) => ({
  email: emailField(locale, signedIn),
  name: named
    ? t.String()
    : { ...name, error: m.checkout_contact_name_error({}, { locale }) },
});
