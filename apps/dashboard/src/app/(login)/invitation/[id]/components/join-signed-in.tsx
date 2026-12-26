import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { Button } from "@rechop/ui/components/button";
import { FieldError } from "@rechop/ui/components/field";
import { Spinner } from "@rechop/ui/components/spinner";
import { useState, useTransition } from "react";

import { AuthHeading } from "../../../../../components/auth-heading";
import { authClient } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import { join } from "./join";

export function JoinWithAccount({
  invitation,
  proof,
}: {
  invitation: OrganizationModel.invitation;
  proof: string;
}) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () =>
            setError(await join(invitation.id, proof)),
          )
        }
      >
        {pending ? <Spinner data-icon="inline-start" /> : null}
        {m.auth_invitation_join({ organization: invitation.organization })}
      </Button>
      <p className="text-muted-foreground text-sm">
        {m.auth_invitation_signed_in_as({ email: invitation.email })}
      </p>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}

export function SwitchAccount({
  invitation,
  signedInAs,
}: {
  invitation: OrganizationModel.invitation;
  signedInAs: string;
}) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <>
      <AuthHeading title={m.auth_invitation_other({ email: invitation.email })}>
        {m.auth_invitation_other_detail({
          current: signedInAs,
          organization: invitation.organization,
        })}
      </AuthHeading>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error: failure } = await authClient.signOut();
            if (failure) {
              setError(failure.message ?? m.auth_invitation_sign_out_failed());
              return;
            }
            window.location.reload();
          })
        }
        variant="outline"
      >
        {m.auth_invitation_sign_out()}
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </>
  );
}
