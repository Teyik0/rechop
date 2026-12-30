import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { Button } from "@rechop/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import { FieldError, FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import { useRouter } from "@teyik0/furin/link";
import { UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "../../../../../../lib/api";
import { m } from "../../../../../../paraglide/messages";
import { RoleField } from "./role-field";
import { teamError } from "./team-error";

interface Values {
  email: string;
  role: OrganizationModel.memberRole;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const blank: Values = { email: "", role: "member" };

export function InviteDialog({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button size="sm" />}>
        <UserPlusIcon data-icon="inline-start" />
        {m.team_invite()}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <InviteForm
          onDone={() => setOpen(false)}
          organizationId={organizationId}
        />
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({
  onDone,
  organizationId,
}: {
  onDone: () => void;
  organizationId: string;
}) {
  const { refresh } = useRouter();
  const [{ error }, onSubmit] = useActionResult(async (values: Values) => {
    const { error: failure } = await authClient.organization.inviteMember({
      ...values,
      organizationId,
    });
    if (failure) {
      await refresh();
      return teamError(failure);
    }
    toast.success(m.team_invite_sent({ email: values.email }));
    onDone();
    await refresh();
  });
  const form = useAppForm({
    defaultValues: blank,
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>{m.team_invite_title()}</DialogTitle>
        <DialogDescription>{m.team_invite_detail()}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField
          name="email"
          validators={{
            onSubmit: ({ value }) =>
              EMAIL.test(value.trim())
                ? undefined
                : { message: m.team_invite_email_wrong() },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="off"
              label={m.team_invite_email()}
              placeholder={m.team_invite_placeholder()}
              required
              spellCheck={false}
              type="email"
            />
          )}
        </form.AppField>
        <form.Field name="role">
          {(field) => (
            <RoleField
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton>{m.team_invite_send()}</SubmitButton>
      </DialogFooter>
    </form>
  );
}
