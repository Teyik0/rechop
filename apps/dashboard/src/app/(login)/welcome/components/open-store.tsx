import type { languageCode } from "@rechop/server/modules/locales/model";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import { CURRENCIES } from "@rechop/server/modules/price-lists/constants";
import { FieldError, FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import { Link, useRouter } from "@teyik0/furin/link";
import { useState } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { AgentWaiting } from "../../../../components/continue-to-agent";
import { StoreNameFields } from "../../../../components/store-name-fields";
import { problemLines } from "../../../../components/toaster";
import {
  agentRequest,
  continueToAgent,
  useAgentLink,
} from "../../../../lib/agent-request";
import { api, authClient } from "../../../../lib/api";
import { languageName } from "../../../../lib/format";
import { openPage } from "../../../../lib/links";
import { m } from "../../../../paraglide/messages";
import { Leave } from "./leave";

const currencies = CURRENCIES.map((code) => ({ label: code, value: code }));

export function OpenStore({
  askPassword,
  defaults,
  email,
}: {
  askPassword: boolean;
  defaults: { currency: (typeof CURRENCIES)[number]; locale: languageCode };
  email: string;
}) {
  const { navigate } = useRouter();
  const agentLink = useAgentLink();
  const languages = LANGUAGE_CODES.map((code) => ({
    label: languageName(code),
    value: code,
  })).toSorted((a, b) => a.label.localeCompare(b.label));
  const [confirm, setConfirm] = useState(askPassword);
  const [opened, setOpened] = useState(false);
  const enter = async () => {
    if (!agentRequest()) {
      openPage("/", { replace: true });
      return;
    }
    setOpened(!(await continueToAgent()));
  };
  const [{ error }, onSubmit] = useActionResult(
    async ({
      password,
      ...body
    }: {
      currency: (typeof CURRENCIES)[number];
      handle: string;
      locale: languageCode;
      name: string;
      password: string;
    }) => {
      if (confirm) {
        const { data, error: failure } = await authClient.signIn.email({
          email,
          password,
        });
        if (failure) {
          return failure.message ?? m.auth_welcome_password_wrong();
        }
        if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
          await navigate(`/two-factor${agentRequest()}`);
          return;
        }
      }
      const { data, error: refused } = await api.organization.post(body);
      if (refused) {
        if (
          "code" in refused.value &&
          refused.value.code === "SIGN_IN_CONFIRMATION_REQUIRED"
        ) {
          setConfirm(true);
          return m.auth_welcome_confirm();
        }
        return problemLines(refused.value).join(" ");
      }
      const { error: switchFailure } = await authClient.organization.setActive({
        organizationId: data.organizationId,
      });
      if (switchFailure) {
        return switchFailure.message ?? m.auth_welcome_open_failed();
      }
      await enter();
    },
  );
  const form = useAppForm({
    defaultValues: {
      name: "",
      handle: "",
      currency: defaults.currency,
      locale: defaults.locale,
      password: "",
    },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  if (opened) {
    return <AgentWaiting title={m.auth_welcome_opened()} />;
  }
  return (
    <>
      <AuthHeading title={m.auth_welcome_heading()}>
        {m.auth_welcome_intro()}
      </AuthHeading>
      <form {...submitOnce(form)} noValidate>
        <FieldGroup>
          <StoreNameFields
            aiFilled={new Set()}
            fields={{ name: "name", handle: "handle" }}
            form={form}
            placeholder={m.auth_open_name_example()}
            withHandle
          />
          <div className="grid grid-cols-2 gap-4">
            <form.AppField name="currency">
              {(field) => (
                <field.SelectField
                  items={currencies}
                  label={m.auth_welcome_currency()}
                  required
                />
              )}
            </form.AppField>
            <form.AppField name="locale">
              {(field) => (
                <field.SelectField
                  items={languages}
                  label={m.auth_welcome_language()}
                  required
                />
              )}
            </form.AppField>
          </div>
          {confirm ? (
            <form.AppField
              name="password"
              validators={{
                onSubmit: ({ value }) =>
                  value ? undefined : { message: m.auth_password_missing() },
              }}
            >
              {(field) => (
                <field.TextField
                  autoComplete="current-password"
                  description={m.auth_welcome_password_hint({ email })}
                  label={m.auth_password()}
                  labelEnd={
                    <Link
                      className="text-muted-foreground hover:text-foreground ml-auto text-sm underline-offset-4 hover:underline"
                      to={agentLink("/forgot-password")}
                    >
                      {m.auth_forgot_link()}
                    </Link>
                  }
                  required
                  type="password"
                />
              )}
            </form.AppField>
          ) : null}
          {error ? <FieldError>{error}</FieldError> : null}
          <SubmitButton>{m.auth_welcome_submit()}</SubmitButton>
        </FieldGroup>
      </form>
      <Leave email={email} />
    </>
  );
}
