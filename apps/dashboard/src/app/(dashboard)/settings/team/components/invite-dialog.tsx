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
import {
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@rechop/ui/components/field";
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

import { authClient } from "../../../../../lib/api";
import { ROLES } from "../constants";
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
        Invite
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
    toast.success(`Invitation sent to ${values.email}.`);
    onDone();
    await refresh();
  });
  const form = useAppForm({
    defaultValues: blank,
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form action={submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>Invite a Teammate</DialogTitle>
        <DialogDescription>
          They get a link by email, valid for 7 days, and join with or without
          an existing account.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField
          name="email"
          validators={{
            onSubmit: ({ value }) =>
              EMAIL.test(value.trim())
                ? undefined
                : { message: "Enter a valid email address." },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="off"
              label="Email"
              placeholder="lea@example.com"
              spellCheck={false}
              type="email"
            />
          )}
        </form.AppField>
        <form.Field name="role">
          {(field) => (
            <FieldSet className="gap-2">
              <FieldLegend variant="label">Role</FieldLegend>
              {ROLES.map(({ description, label, value }) => (
                <label
                  className="has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring/50 flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-focus-visible:ring-3"
                  htmlFor={`role-${value}`}
                  key={value}
                >
                  <input
                    checked={field.state.value === value}
                    className="accent-primary mt-0.5 outline-none"
                    id={`role-${value}`}
                    name="role"
                    onChange={() => field.handleChange(value)}
                    type="radio"
                    value={value}
                  />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{label}</span>
                    <span className="text-muted-foreground text-xs text-pretty">
                      {description}
                    </span>
                  </span>
                </label>
              ))}
            </FieldSet>
          )}
        </form.Field>
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>Send Invitation</SubmitButton>
      </DialogFooter>
    </form>
  );
}
