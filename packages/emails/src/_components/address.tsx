import { Text } from "react-email";

import type { Language } from "./brand";
import { paragraph } from "./layout";

export interface PostalAddress {
  city: string;
  country: string;
  line1: string;
  line2?: string;
  name: string;
  postalCode: string;
  region?: string;
}

export function Address({
  address,
  language,
}: {
  address: PostalAddress;
  language: Language;
}) {
  return (
    <Text className={`mt-1 ${paragraph}`}>
      {Object.entries({
        name: address.name,
        line1: address.line1,
        line2: address.line2,
        city: `${address.postalCode} ${address.city}`.trim(),
        region: address.region,
        country: new Intl.DisplayNames([language], { type: "region" }).of(
          address.country,
        ),
      })
        .filter(([, line]) => line)
        .map(([field, line]) => (
          <span key={field}>
            {line}
            <br />
          </span>
        ))}
    </Text>
  );
}
