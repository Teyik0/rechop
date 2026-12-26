import type * as StoreModel from "@rechop/server/modules/stores/model";
import { AddressInput } from "@rechop/ui/components/address-input";
import { Field, FieldError, FieldLabel } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import type { ComponentProps, ReactNode } from "react";

import { api } from "../lib/api";
import { getLocale } from "../paraglide/runtime";

export function AddressField({
  country,
  label,
  meta: { errors, isTouched, isValid },
  name,
  ...input
}: Pick<
  ComponentProps<typeof AddressInput>,
  | "autoComplete"
  | "onBlur"
  | "onPick"
  | "onValueChange"
  | "placeholder"
  | "value"
> & {
  country: StoreModel.country;
  label: ReactNode;
  meta: Pick<ComponentProps<typeof FieldError>, "errors"> & {
    isTouched: boolean;
    isValid: boolean;
  };
  name: string;
}) {
  const invalid = isTouched && !isValid;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <AddressInput
        {...input}
        aria-invalid={invalid}
        id={name}
        name={name}
        read={async (placeId, session) => {
          const { data } = await api.addresses.read.post({
            placeId,
            language: getLocale(),
            session,
          });
          return data;
        }}
        render={<Input />}
        suggest={async (typed, session) => {
          const { data } = await api.addresses.suggestions.post({
            input: typed,
            country,
            language: getLocale(),
            session,
          });
          return data ?? [];
        }}
      />
      {invalid ? <FieldError errors={errors} /> : null}
    </Field>
  );
}
