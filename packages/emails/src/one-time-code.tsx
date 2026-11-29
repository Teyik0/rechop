import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Preview,
  Section,
  Tailwind,
  Text,
} from "react-email";

const PURPOSES = {
  "sign-in": "vous connecter",
  "email-verification": "vérifier votre adresse email",
  "forget-password": "réinitialiser votre mot de passe",
  "change-email": "confirmer votre nouvelle adresse email",
} as const;

function OneTimeCode({
  code,
  purpose,
}: {
  code: string;
  purpose: keyof typeof PURPOSES;
}) {
  return (
    <Html lang="fr">
      <Head />
      <Preview>Votre code Spice World : {code}</Preview>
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
                Voici votre code pour {PURPOSES[purpose]} :
              </Text>
              <Text className="my-6 text-center font-mono text-3xl font-bold tracking-[0.4em] text-[#1a1f36]">
                {code}
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Il expire dans 5 minutes. Si vous n'êtes pas à l'origine de
                cette demande, ignorez cet email.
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

export default OneTimeCode;
