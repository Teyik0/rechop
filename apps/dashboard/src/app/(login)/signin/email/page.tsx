import { EmailSignInForm } from "@rechop/ui/components/email-sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../../components/auth-heading";
import { authClient } from "../../../../lib/api";
import { finishSignIn, invitationToReturnTo } from "../../../../lib/sign-in";

export const route = defineRoute("/(login)/signin/email/")
  .config({
    mode: "ssg",
    query: t.Object({ returnTo: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: "Sign In with Email — Rechop" }] }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const { navigate } = useRouter();
  return (
    <>
      <AuthHeading title="Sign in with email">
        We’ll email you a one-time code or a sign-in link. No password needed.
      </AuthHeading>
      <EmailSignInForm
        send={async ({ email, method }) => {
          const invitation = invitationToReturnTo();
          const { error } =
            method === "code"
              ? await authClient.emailOtp.sendVerificationOtp({
                  email,
                  type: "sign-in",
                })
              : await authClient.signIn.magicLink({
                  email,
                  callbackURL: `${window.location.origin}${invitation ?? "/signin/continue"}`,
                  errorCallbackURL: `${window.location.origin}${invitation ?? "/signin"}`,
                });
          return error
            ? error.message || "Sending failed. Try again."
            : undefined;
        }}
        verify={async ({ email, code }) => {
          const { data, error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.message ?? "This code is invalid or expired.";
          }
          return await finishSignIn(navigate, data);
        }}
      />
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to="/signin"
      >
        Back to Sign In
      </Link>
    </>
  );
}
