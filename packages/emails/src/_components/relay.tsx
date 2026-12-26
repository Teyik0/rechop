import { Text } from "react-email";

import type { PostalAddress } from "./address";
import { Address } from "./address";
import type { Language } from "./brand";
import { paragraph, title } from "./layout";

export interface Relay {
  network: string;
  place: PostalAddress;
}

const TEXTS = {
  fr: {
    relay: (network: string) => `Point relais ${network}`,
    collect:
      "Le transporteur vous préviendra sur votre mobile quand le colis y sera. Une pièce d'identité vous sera demandée.",
  },
  en: {
    relay: (network: string) => `${network} relay point`,
    collect:
      "The carrier will text you once the parcel is there. You will be asked for proof of identity.",
  },
};

export function RelayPoint({
  language,
  relay: { network, place },
}: {
  language: Language;
  relay: Relay;
}) {
  const texts = TEXTS[language];
  return (
    <>
      <Text className={title}>{texts.relay(network)}</Text>
      <Address address={place} language={language} />
      <Text className={paragraph}>{texts.collect}</Text>
    </>
  );
}
