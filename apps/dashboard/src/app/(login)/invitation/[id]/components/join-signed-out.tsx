import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignUpForm } from "@rechop/ui/components/sign-up-form";

import { authClient } from "../../../../../lib/api";
import { pageUrl } from "../../../../../lib/links";
import { m } from "../../../../../paraglide/messages";
import { getLocale } from "../../../../../paraglide/runtime";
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
      <FieldSeparator>{m.auth_or()}</FieldSeparator>
      <OtherMethods invitation={path} />
    </>
  ) : (
    <>
      <GoogleSignInForm
        action={async () => {
          const { error } = await authClient.signIn.social({
            provider: "google",
            callbackURL: pageUrl(path),
            errorCallbackURL: pageUrl(path),
          });
          return error ? error.message || m.auth_google_failed() : undefined;
        }}
        locale={getLocale()}
      />
      <FieldSeparator>{m.auth_or()}</FieldSeparator>
      <SignUpForm
        action={async ({ email, name, password }) => {
          const { error } = await authClient.signUp.email(
            { email, name, password },
            { body: { invitationId: invitation.id, proof } },
          );
          if (error) {
            return error.message ?? m.auth_signup_failed();
          }
          const signedIn = await authClient.signIn.email({ email, password });
          if (signedIn.error) {
            return signedIn.error.message ?? m.auth_signin_failed();
          }
          return await join(invitation.id, proof);
        }}
        fixedEmail={invitation.email}
        locale={getLocale()}
        submitLabel={m.auth_invitation_create()}
      />
    </>
  );
}
