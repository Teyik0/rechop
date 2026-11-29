import { EmailSignInForm } from "@spice-world/ui/components/email-sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";

import { AuthHeading } from "../../../../components/auth-heading";
import { authClient } from "../../../../lib/api";
import { requireAdmin } from "../../../../lib/require-admin";

export const route = defineRoute("/(login)/signin/email/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: "Sign In with Email — Spice World" }] }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const navigate = useNavigate();
  return (
    <>
      <AuthHeading title="Sign in with email">
        We’ll email you a one-time code or a sign-in link. No password needed.
      </AuthHeading>
      <EmailSignInForm
        send={async ({ email, method }) => {
          const { error } =
            method === "code"
              ? await authClient.emailOtp.sendVerificationOtp({
                  email,
                  type: "sign-in",
                })
              : await authClient.signIn.magicLink({
                  email,
                  callbackURL: `${window.location.origin}/signin/continue`,
                  errorCallbackURL: `${window.location.origin}/signin`,
                });
          return error
            ? error.message || "Sending failed. Try again."
            : undefined;
        }}
        verify={async ({ email, code }) => {
          const { error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.message ?? "This code is invalid or expired.";
          }
          const denied = await requireAdmin();
          if (denied) {
            return denied;
          }
          await navigate({ to: "/" });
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
