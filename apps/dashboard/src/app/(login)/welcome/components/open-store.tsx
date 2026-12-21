import type { languageCode } from "@rechop/server/modules/locales/model";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import { CURRENCIES } from "@rechop/server/modules/price-lists/constants";
import {
  MAX_STORE_NAME,
  STORE_HANDLE,
} from "@rechop/server/modules/stores/constants";
import { FieldError, FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { useRef, useState } from "react";

import { problemLines } from "../../../../components/toaster";
import { api, authClient } from "../../../../lib/api";
import { languageName } from "../../../../lib/locales";
import { HANDLE_CHECK_MS, MAX_HANDLE } from "../constants";

const HANDLE_RULE =
  "Use lowercase letters, digits and inner hyphens, up to 63 characters.";

const openForm = standardSchema(
  t.Object({
    name: t.String({
      pattern: "\\S",
      maxLength: MAX_STORE_NAME,
      error: "Enter a store name.",
    }),
    handle: t.String({
      pattern: STORE_HANDLE.source,
      maxLength: MAX_HANDLE,
      error: HANDLE_RULE,
    }),
    currency: t.UnionEnum(CURRENCIES),
    locale: t.UnionEnum(LANGUAGE_CODES),
    password: t.String(),
  }),
);

const currencies = CURRENCIES.map((code) => ({ label: code, value: code }));
const languages = LANGUAGE_CODES.map((code) => ({
  label: languageName(code),
  value: code,
})).toSorted((a, b) => a.label.localeCompare(b.label));

const handleOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_HANDLE)
    .replace(/^-+|-+$/gu, "");

async function handleProblem(handle: string) {
  const { error } = await api.organization.handles({ handle }).get();
  if (error?.status === 409) {
    return { message: "Another store already uses this handle." };
  }
  return error?.status === 422
    ? { message: "This handle is reserved." }
    : undefined;
}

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
  const [confirm, setConfirm] = useState(askPassword);
  const derived = useRef("");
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
          await navigate("/two-factor");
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
      await navigate({ to: "/", replace: true });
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
    validators: { onSubmit: openForm },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField
          listeners={{
            onChange: ({ value }) => {
              const handle = handleOf(value);
              if (form.getFieldValue("handle") === derived.current) {
                form.setFieldValue("handle", handle);
              }
              derived.current = handle;
            },
          }}
          name="name"
        >
          {(field) => (
            <field.TextField
              autoComplete="organization"
              label="Store name"
              placeholder="Épices du Monde"
            />
          )}
        </form.AppField>
        <form.AppField
          name="handle"
          validators={{
            onChange: ({ value }) =>
              STORE_HANDLE.test(value) ? undefined : { message: HANDLE_RULE },
            onChangeAsyncDebounceMs: HANDLE_CHECK_MS,
            onChangeAsync: ({ value }) => handleProblem(value),
          }}
        >
          {(field) => (
            <field.TextField
              autoCapitalize="none"
              description={
                field.state.meta.isValidating
                  ? "Checking…"
                  : "Your store’s unique name in Rechop and its API."
              }
              label="Handle"
              placeholder="epices-du-monde"
              spellCheck={false}
            />
          )}
        </form.AppField>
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
                    to="/forgot-password"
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
  );
}
