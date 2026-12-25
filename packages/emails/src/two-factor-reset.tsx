import { Hr, Text } from "react-email";

import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const brand = { language: "en", name: PLATFORM } as const;

export const twoFactorResetSubject = brandedSubject(
  brand,
  "Your two-factor authentication was reset",
);

function TwoFactorReset({ signInLink }: { signInLink: string }) {
  return (
    <Layout brand={brand} preview={twoFactorResetSubject}>
      <Text className={paragraph}>
        The Rechop team reset the two-factor authentication of your account. You
        were signed out everywhere, and your connected assistants were
        disconnected.
      </Text>
      <Text className={paragraph}>
        Sign in again, then set up two-factor authentication with your new
        device. Your API keys work again once it is on.
      </Text>
      <Button href={signInLink}>Sign In</Button>
      <Hr className={divider} />
      <Text className={paragraph}>
        You did not ask for this? Someone may be trying to get into your
        account. Choose a new password right away, then set up two-factor
        authentication before they do.
      </Text>
    </Layout>
  );
}

TwoFactorReset.PreviewProps = {
  signInLink: "https://dashboard.rechop.app",
} satisfies Parameters<typeof TwoFactorReset>[0];

export default TwoFactorReset;
