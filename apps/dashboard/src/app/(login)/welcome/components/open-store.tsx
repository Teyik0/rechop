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
import { languageName } from "../../../../lib/locales";

const currencies = CURRENCIES.map((code) => ({ label: code, value: code }));
const languages = LANGUAGE_CODES.map((code) => ({
  label: languageName(code),
  value: code,
})).toSorted((a, b) => a.label.localeCompare(b.label));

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
  const [confirm, setConfirm] = useState(askPassword);
  const [opened, setOpened] = useState(false);
  const enter = async () => {
    if (!agentRequest()) {
      await navigate({ to: "/", replace: true });
      return;
    }
    setOpened(!(await continueToAgent(navigate)));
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
          return failure.message ?? "This password is wrong. Try again.";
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
          return "Enter your password to confirm it’s you.";
        }
        return problemLines(refused.value).join(" ");
      }
      const { error: switchFailure } = await authClient.organization.setActive({
        organizationId: data.organizationId,
      });
      if (switchFailure) {
        return switchFailure.message ?? "Couldn’t open your store. Reload.";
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
    return <AgentWaiting title="Your store is open" />;
  }
  return (
    <>
      <AuthHeading title="Name your store">
        You can change the name, prices and languages later. The handle stays.
      </AuthHeading>
      <form {...submitOnce(form)} noValidate>
        <FieldGroup>
          <StoreNameFields
            aiFilled={new Set()}
            fields={{ name: "name", handle: "handle" }}
            form={form}
            placeholder="Épices du Monde"
            withHandle
          />
          <div className="grid grid-cols-2 gap-4">
            <form.AppField name="currency">
              {(field) => (
                <field.SelectField items={currencies} label="Currency" />
              )}
            </form.AppField>
            <form.AppField name="locale">
              {(field) => (
                <field.SelectField items={languages} label="Language" />
              )}
            </form.AppField>
          </div>
          {confirm ? (
            <form.AppField
              name="password"
              validators={{
                onSubmit: ({ value }) =>
                  value ? undefined : { message: "Enter your password." },
              }}
            >
              {(field) => (
                <field.TextField
                  autoComplete="current-password"
                  description={`Confirm it’s you, ${email}, before your store opens.`}
                  label="Password"
                  labelEnd={
                    <Link
                      className="text-muted-foreground hover:text-foreground ml-auto text-sm underline-offset-4 hover:underline"
                      to={agentLink("/forgot-password")}
                    >
                      Forgot your password?
                    </Link>
                  }
                  type="password"
                />
              )}
            </form.AppField>
          ) : null}
          {error ? <FieldError>{error}</FieldError> : null}
          <SubmitButton>Open My Store</SubmitButton>
        </FieldGroup>
      </form>
    </>
  );
}
