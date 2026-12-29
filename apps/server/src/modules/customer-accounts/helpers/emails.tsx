import type { Brand } from "@rechop/emails/src/_components/brand";
import {
  languageOf,
  storeBrandName,
} from "@rechop/emails/src/_components/brand";
import CustomerCode, {
  customerCodeSubject,
} from "@rechop/emails/src/customer-code";
import type { CustomerEvent } from "@rechop/emails/src/customer-notice";
import CustomerNotice, {
  customerNoticeSubject,
} from "@rechop/emails/src/customer-notice";
import { log } from "evlog";

import type { languageCode } from "../../locales/model";
import type { Sender } from "../../orders/helpers/order-emails";
import { send } from "../../orders/helpers/order-emails";
import type { Shop } from "../../stores/helpers/queries";
import type { CodePurpose } from "../constants";

export const servedIn = (shop: Shop, asked?: languageCode) => {
  const locale = asked ?? shop.locales.find(({ isDefault }) => isDefault)?.code;
  return locale && shop.locales.some(({ code }) => code === locale)
    ? locale
    : undefined;
};

const brandOf = (locale: languageCode, { name, replyTo }: Sender): Brand => ({
  contactEmail: replyTo,
  language: languageOf(locale),
  name: storeBrandName(name),
});

export async function sendCode(
  to: string,
  from: Sender,
  {
    code,
    id,
    locale,
    purpose,
  }: { code: string; id: string; locale: languageCode; purpose: CodePurpose },
) {
  const brand = brandOf(locale, from);
  try {
    return await send(to, brand, `customer-code/${id}`, {
      subject: customerCodeSubject(brand, code, purpose),
      react: <CustomerCode brand={brand} code={code} purpose={purpose} />,
    });
  } catch (error) {
    log.error({ message: "Customer code not sent", id, error });
    return false;
  }
}

export async function tell(
  to: string,
  from: Sender | undefined,
  {
    event,
    key,
    locale,
  }: { event: CustomerEvent; key: string; locale: languageCode },
) {
  if (!from) {
    return false;
  }
  const brand = brandOf(locale, from);
  try {
    return await send(to, brand, key, {
      subject: customerNoticeSubject(brand, event),
      react: <CustomerNotice brand={brand} event={event} />,
    });
  } catch (error) {
    log.error({ message: "Customer notice not sent", key, error });
    return false;
  }
}
