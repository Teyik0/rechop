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
import { t } from "elysia";
import { useCallback } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../components/chat";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import { organizationFormTool } from "./organization-chat-form";

const renameForm = standardSchema(
  t.Object({
    name: t.With(OrganizationModel.renameBody.properties.name, {
      error: () => m.rules_organization_name({ max: MAX_STORE_NAME }),
    }),
  }),
);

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
    validators: { onSubmit: renameForm },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { data, error } = await api.organization.patch(value);
      if (error) {
        toastProblem(error.value);
        return;
      }
      form.reset(data);
      toast.success(m.settings_organization_renamed());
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
    <form {...submitOnce(form)} noValidate>
      <SettingsCard
        description={m.settings_organization_note()}
        footer={
          canManage ? (
            <>
              <span>{m.settings_organization_kept()}</span>
              <SubmitButton size="sm">{m.common_save()}</SubmitButton>
            </>
          ) : (
            <span>{m.settings_organization_owner()}</span>
          )
        }
        title={m.settings_organization_name()}
      >
        <fieldset className="border-t px-4 py-4" disabled={!canManage}>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                autoComplete="organization"
                label={
                  <>
                    {m.common_name()}
                    <AiFilled when={aiFilled.has("name")} />
                  </>
                }
                maxLength={MAX_STORE_NAME}
                required
              />
            )}
          </form.AppField>
        </fieldset>
      </SettingsCard>
    </form>
  );
}
