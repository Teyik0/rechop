import * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { MAX_STORE_NAME } from "@rechop/server/modules/stores/constants";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useRouter } from "@teyik0/furin/link";
import { useCallback } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../components/chat";
import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { organizationFormTool } from "./organization-chat-form";

export function OrganizationNameCard({
  canManage,
  name,
}: {
  canManage: boolean;
  name: string;
}) {
  const { refresh } = useRouter();
  const form = useAppForm({
    defaultValues: { name },
    validators: { onSubmit: standardSchema(OrganizationModel.renameBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { data, error } = await api.organization.patch(value);
      if (error) {
        toastProblem(error.value);
        return;
      }
      form.reset(data);
      toast.success("Organization renamed.");
      await refresh();
    },
  });
  const recap = useCallback(() => form.state.values, [form]);
  const aiFilled = useChatForm(form, {
    ...organizationFormTool,
    recap,
    enabled: canManage,
  });

  return (
    <form action={submitOnce(form)} noValidate>
      <SettingsCard
        description="Your team’s name, at the top of the sidebar and in invitations. Customers never see it: they see the name of each store, set on Stores."
        footer={
          canManage ? (
            <>
              <span>Your stores keep their own names.</span>
              <SubmitButton size="sm">Save</SubmitButton>
            </>
          ) : (
            <span>Only owners rename the organization.</span>
          )
        }
        title="Organization Name"
      >
        <fieldset className="border-t px-4 py-4" disabled={!canManage}>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                autoComplete="organization"
                label={
                  <>
                    Name
                    <AiFilled when={aiFilled.has("name")} />
                  </>
                }
                maxLength={MAX_STORE_NAME}
              />
            )}
          </form.AppField>
        </fieldset>
      </SettingsCard>
    </form>
  );
}
