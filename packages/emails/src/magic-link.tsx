import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "react-email";

function MagicLink({ signInLink }: { signInLink: string }) {
  return (
    <Html lang="fr">
      <Head />
      <Preview>Votre lien de connexion Spice World</Preview>
      <Tailwind>
        <Body className="bg-[#f6f9fc] font-sans" lang="fr">
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Img
                alt="Spice World"
                height="100"
                src="/static/spice-world-logo-2.webp"
                width="100"
              />
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Cliquez sur le bouton ci-dessous pour vous connecter à Spice
                World. Le lien expire dans 5 minutes et ne fonctionne qu'une
                fois.
              </Text>
              <Link
                className="block w-full rounded bg-[#656ee8] py-2.5 text-center text-base font-bold text-white no-underline"
                href={signInLink}
              >
                Se connecter
              </Link>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Si vous n'êtes pas à l'origine de cette demande, ignorez cet
                email.
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                — L'équipe de Spice World
              </Text>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-xs leading-4 text-[#8898aa]">
                Épices, 123 Rue des Saveurs, Paris, France
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

export default MagicLink;
