import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { Button } from "@rechop/ui/components/button";
import { FieldError } from "@rechop/ui/components/field";
import { Spinner } from "@rechop/ui/components/spinner";
import { useState, useTransition } from "react";

import { AuthHeading } from "../../../../../components/auth-heading";
import { authClient } from "../../../../../lib/api";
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
        Join {invitation.organization}
      </Button>
      <p className="text-muted-foreground text-sm">
        Signed in as {invitation.email}.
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
      <AuthHeading title={`This invitation is for ${invitation.email}`}>
        You are signed in as {signedInAs}. Sign out to join{" "}
        {invitation.organization} with the invited address.
      </AuthHeading>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error: failure } = await authClient.signOut();
            if (failure) {
              setError(failure.message ?? "Couldn’t sign out. Try again.");
              return;
            }
            window.location.reload();
          })
        }
        variant="outline"
      >
        Sign Out and Continue
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </>
  );
}
