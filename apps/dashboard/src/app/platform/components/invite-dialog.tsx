import * as PlatformModel from "@rechop/server/modules/platform/model";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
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
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useRouter } from "@teyik0/furin/link";
import { useState } from "react";
import { toast } from "sonner";

import { RoleField } from "../../(dashboard)/settings/team/components/role-field";
import { problemLines } from "../../../components/toaster";
import { api } from "../../../lib/api";
import { REASON_LABEL } from "./action-dialog";
import { TEAM_REASON, toastChange } from "./team-actions";

type Organization = PlatformModel.organization;

type Invitation =
  | { organization: Organization }
  | { joinable: Organization[]; user: PlatformModel.user };

const invitationSchema = standardSchema(PlatformModel.invitationBody);

export function InviteDialog({
  action,
  className,
  ...invitation
}: Invitation & { action: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={<Button className={className} size="sm" variant="outline" />}
      >
        {action}…
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <InviteForm invitation={invitation} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({
  invitation,
  onDone,
}: {
  invitation: Invitation;
  onDone: () => void;
}) {
  const { invalidatePrefetch, refresh } = useRouter();
  const invited = "user" in invitation ? invitation.user : null;
  const [organization, setOrganization] = useState(
    "organization" in invitation ? invitation.organization : null,
  );
  const [{ error }, onSubmit] = useActionResult(
    async (body: PlatformModel.invitationBody) => {
      if (!organization) {
        return "Choose an organization.";
      }
      const { data, error: failure } = await api.platform
        .merchants({ id: organization.id })
        .invitations.post({ ...body, email: body.email.trim() });
      if (failure) {
        return problemLines(failure.value).join(" ");
      }
      if (data.emailed) {
        toastChange(
          `Invitation sent to ${body.email}. They join once they accept it.`,
          data.ownersEmailed,
        );
      } else {
        toast.warning(
          `The invitation to ${body.email} did not leave. Cancel it, then invite them again.`,
        );
      }
      invalidatePrefetch("/platform", "layout");
      onDone();
      await refresh();
    },
  );
  const defaultValues: PlatformModel.invitationBody = {
    email: invited?.email ?? "",
    role: "member",
    reason: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onSubmit: invitationSchema },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>
          {invited
            ? `Add ${invited.name || invited.email} to an Organization`
            : `Invite Someone to ${organization?.name}`}
        </DialogTitle>
        <DialogDescription className="grid gap-2">
          <span className="text-foreground font-medium">
            Did an owner ask for this? A member sees the customers of this
            merchant.
          </span>
          <span>
            They get a link by email, valid for 7 days, and nothing opens until
            they accept. Every owner gets an email.
          </span>
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {"joinable" in invitation ? (
          <OrganizationField
            joinable={invitation.joinable}
            onChange={setOrganization}
            value={organization}
          />
        ) : (
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                autoComplete="off"
                label="Email"
                placeholder="lea@example.com"
                required
                spellCheck={false}
                type="email"
              />
            )}
          </form.AppField>
        )}
        <form.Field name="role">
          {(field) => (
            <RoleField
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label={REASON_LABEL}
              placeholder={TEAM_REASON}
              required
              rows={2}
            />
          )}
        </form.AppField>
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

function OrganizationField({
  joinable,
  onChange,
  value,
}: {
  joinable: Organization[];
  onChange: (organization: Organization | null) => void;
  value: Organization | null;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="organization" required>
        Organization
      </FieldLabel>
      <Combobox
        items={joinable}
        itemToStringLabel={({ name }: Organization) => name}
        onValueChange={onChange}
        value={value}
      >
        <ComboboxInput
          autoComplete="off"
          id="organization"
          placeholder="Search merchants…"
          required
        />
        <ComboboxContent>
          <ComboboxEmpty>No merchant found.</ComboboxEmpty>
          <ComboboxList>
            {(organization: Organization) => (
              <ComboboxItem key={organization.id} value={organization}>
                {organization.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}
