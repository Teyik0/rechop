import { ResetPasswordForm } from "@rechop/ui/components/reset-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { authClient } from "../../../lib/api";
import { invitationIn } from "../../../lib/sign-in";

export const route = defineRoute("/(login)/reset-password/")
  .config({
    mode: "ssr",
    query: t.Object({
      returnTo: t.Optional(t.String()),
      token: t.Optional(t.String()),
    }),
  })
  .head(() => ({ meta: [{ title: "Reset Password — Rechop" }] }))
  .page(({ query: { returnTo, token } }) => {
    const invitation = invitationIn(returnTo);
    const goBack = invitation ? (
      <a className={backLink} href={invitation}>
        Back to the Invitation
      </a>
    ) : (
      <Link className={backLink} to="/signin">
        Back to Sign In
      </Link>
    );
    if (token) {
      return (
        <>
          <AuthHeading title="Choose a new password">
            Use at least 8 characters.
          </AuthHeading>
          <ResetPasswordForm
            action={async ({ newPassword }) => {
              const { error } = await authClient.resetPassword({
                newPassword,
                token,
              });
              return error
                ? "This reset link is invalid or has expired. Request a new one."
                : undefined;
            }}
          />
          {goBack}
        </>
      );
    }

    return (
      <>
        <AuthHeading title="This link is invalid">
          The reset link is incomplete or has expired.{" "}
          <Link
            className="text-foreground underline underline-offset-4"
            search={invitation ? { returnTo: invitation } : {}}
            to="/forgot-password"
          >
            Request a new one
          </Link>
          .
        </AuthHeading>
        {goBack}
      </>
    );
  });

const backLink =
  "text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline";
