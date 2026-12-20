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

function Invitation({
  email,
  expiresInDays,
  inviter,
  link,
  organization,
  owner,
}: {
  email: string;
  expiresInDays: number;
  inviter: string;
  link: string;
  organization: string;
  owner: boolean;
}) {
  return (
    <Html lang="fr">
      <Head />
      <Preview>{`${inviter} vous invite à rejoindre ${organization}`}</Preview>
      <Tailwind>
        <Body className="bg-[#f6f9fc] font-sans" lang="fr">
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Text className="m-0 text-2xl font-bold tracking-tight text-[#0d0906]">
                Rechop
              </Text>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-xl leading-7 font-bold text-[#0d0906]">
                {inviter} vous invite à rejoindre {organization}
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                {owner
                  ? `En tant que propriétaire, vous pourrez gérer les boutiques de ${organization}, son équipe et ses clés API.`
                  : `En tant que membre, vous pourrez gérer les commandes, les produits et les stocks de ${organization}.`}
              </Text>
              <Link
                className="block w-full rounded bg-[#656ee8] py-2.5 text-center text-base font-bold text-white no-underline"
                href={link}
              >
                Rejoindre {organization}
              </Link>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Ce lien est réservé à {email} et expire dans {expiresInDays}{" "}
                jours. Vous ne connaissez pas {inviter} ? Ignorez cet email.
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                — L'équipe Rechop
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

export default Invitation;
