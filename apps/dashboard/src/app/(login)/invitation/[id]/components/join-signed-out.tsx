import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignUpForm } from "@rechop/ui/components/sign-up-form";

import { authClient } from "../../../../../lib/api";
import { OtherMethods, SignIn } from "../../../signin/components/sign-in";
import { join } from "./join";

export function JoinSignedOut({
  invitation,
  path,
  proof,
}: {
  invitation: OrganizationModel.invitation;
  path: string;
  proof: string;
}) {
  return invitation.hasAccount ? (
    <>
      <SignIn defaultEmail={invitation.email} invitation={path} />
      <FieldSeparator>Or</FieldSeparator>
      <OtherMethods invitation={path} />
    </>
  ) : (
    <>
      <GoogleSignInForm
        action={async () => {
          const { error } = await authClient.signIn.social({
            provider: "google",
            callbackURL: `${window.location.origin}${path}`,
            errorCallbackURL: `${window.location.origin}${path}`,
          });
          return error
            ? error.message || "Google sign-in failed. Try again."
            : undefined;
        }}
      />
      <FieldSeparator>Or</FieldSeparator>
      <SignUpForm
        action={async ({ email, name, password }) => {
          const { error } = await authClient.signUp.email(
            { email, name, password },
            { body: { invitationId: invitation.id, proof } },
          );
          if (error) {
            return error.message ?? "Couldn’t create the account. Try again.";
          }
          const signedIn = await authClient.signIn.email({ email, password });
          if (signedIn.error) {
            return signedIn.error.message ?? "Sign in failed. Try again.";
          }
          return await join(invitation.id, proof);
        }}
        fixedEmail={invitation.email}
        submitLabel="Create Account and Join"
      />
    </>
  );
}
