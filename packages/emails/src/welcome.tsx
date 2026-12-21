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

function Welcome({
  dashboardLink,
  storeName,
}: {
  dashboardLink: string;
  storeName: string;
}) {
  return (
    <Html lang="fr">
      <Head />
      <Preview>{`${storeName} est ouverte sur Rechop`}</Preview>
      <Tailwind>
        <Body className="bg-[#f6f9fc] font-sans" lang="fr">
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Text className="m-0 text-2xl font-bold tracking-tight text-[#0d0906]">
                Rechop
              </Text>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Bienvenue ! Votre boutique {storeName} est créée sur Rechop.
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Ajoutez vos produits, leurs prix et vos tarifs de livraison
                depuis votre tableau de bord. Les paiements et le branchement de
                votre site arrivent bientôt : vous ne vendez rien tant qu'ils ne
                sont pas activés.
              </Text>
              <Link
                className="block w-full rounded bg-[#656ee8] py-2.5 text-center text-base font-bold text-white no-underline"
                href={dashboardLink}
              >
                Ouvrir mon tableau de bord
              </Link>
              <Hr className="my-5 border-t-[#e6ebf1]" />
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

export default Welcome;
