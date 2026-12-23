import type { ReactNode } from "react";
import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "react-email";

import type { Brand } from "./brand";

const SIGNATURE = {
  en: (name: string) => `— The ${name} team`,
  fr: (name: string) => `— L'équipe ${name}`,
};

const CONTACT = {
  en: "A question? Reply to this email or write to",
  fr: "Une question ? Répondez à cet e-mail ou écrivez à",
};

export const paragraph = "text-left text-base leading-6 text-[#525f7f]";

export const divider = "my-5 border-t-[#e6ebf1]";

export const title =
  "mb-0 text-left text-base leading-6 font-bold text-[#0d0906]";

export function Layout({
  brand,
  children,
  preview,
}: {
  brand: Brand;
  children: ReactNode;
  preview: string;
}) {
  return (
    <Html lang={brand.language}>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind>
        <Body className="bg-[#f6f9fc] font-sans" lang={brand.language}>
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Text className="m-0 text-2xl font-bold tracking-tight text-[#0d0906]">
                {brand.name}
              </Text>
              <Hr className={divider} />
              {children}
              <Text className={paragraph}>
                {SIGNATURE[brand.language](brand.name)}
              </Text>
              {brand.contactEmail ? (
                <>
                  <Hr className={divider} />
                  <Text className="text-left text-sm leading-5 text-[#525f7f]">
                    {CONTACT[brand.language]}{" "}
                    <Link
                      href={`mailto:${encodeURIComponent(brand.contactEmail).replace("%40", "@")}`}
                    >
                      {brand.contactEmail}
                    </Link>
                    .
                  </Text>
                </>
              ) : null}
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

export function Button({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) {
  return (
    <Link
      className="block w-full rounded bg-[#656ee8] py-2.5 text-center text-base font-bold text-white no-underline"
      href={href}
    >
      {children}
    </Link>
  );
}
