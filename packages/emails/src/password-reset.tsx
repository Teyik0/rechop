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

const baseUrl = process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : "http://localhost:3000";

function PasswordReset() {
  return (
    <Html lang="fr">
      <Head />
      <Preview>Votre mot de passe Rechop a été réinitialisé</Preview>
      <Tailwind
        config={{
          theme: {
            extend: {
              colors: {
                brand: "#007291",
              },
            },
          },
        }}
      >
        <Body className="bg-[#f6f9fc] font-sans" lang="fr">
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Text className="m-0 text-2xl font-bold tracking-tight text-[#0d0906]">
                Rechop
              </Text>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Votre mot de passe a été réinitialisé avec succès.
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Vous pouvez maintenant vous connecter à votre compte Rechop avec
                votre nouveau mot de passe.
              </Text>
              <Link
                className="block w-full rounded bg-[#656ee8] py-2.5 text-center text-base font-bold text-white no-underline"
                href={`${baseUrl}/signin`}
              >
                Se connecter
              </Link>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Si vous n'êtes pas à l'origine de ce changement, veuillez
                contacter notre support immédiatement via notre{" "}
                <Link className="text-[#556cd6]" href={`${baseUrl}/support`}>
                  formulaire de support
                </Link>
                .
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                Pour votre sécurité, nous vous recommandons de :
              </Text>
              <Text className="pl-4 text-left text-base leading-6 text-[#525f7f]">
                • Utiliser un mot de passe unique pour chaque service
                <br />• Activer l'authentification à deux facteurs si disponible
                <br />• Ne jamais partager votre mot de passe avec qui que ce
                soit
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

export default PasswordReset;
