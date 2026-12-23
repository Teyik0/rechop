import type * as StoreModel from "@rechop/server/modules/stores/model";
import { AddressInput } from "@rechop/ui/components/address-input";
import { useLocale } from "@teyik0/furin";
import type { ComponentProps } from "react";
import { useId } from "react";

import { FormField } from "../../../components/form";
import { Input } from "../../../components/ui/input";
import { api } from "../../../lib/api";
import { m } from "../../../paraglide/messages";

export function Street({
  country,
  errors,
  invalid,
  ...input
}: Pick<
  ComponentProps<typeof AddressInput>,
  "name" | "onBlur" | "onPick" | "onValueChange" | "value"
> & {
  country: StoreModel.country;
  errors: ({ message?: string } | undefined)[];
  invalid: boolean;
}) {
  const id = useId();
  const locale = useLocale();
  return (
    <FormField
      errors={errors}
      htmlFor={id}
      invalid={invalid}
      label={m.checkout_street_label()}
    >
      <AddressInput
        {...input}
        aria-invalid={invalid}
        autoComplete="shipping address-line1"
        id={id}
        itemClassName="rounded-none"
        placeholder={m.checkout_street_placeholder()}
        popupClassName="rounded-none"
        read={async (picked, session) => {
          const { data } = await api.addresses.read.post({
            id: picked,
            language: locale,
            session,
          });
          return data;
        }}
        render={<Input />}
        suggest={async (typed, session) => {
          const { data } = await api.addresses.suggestions.post({
            input: typed,
            country,
            language: locale,
            session,
          });
          return data ?? [];
        }}
      />
    </FormField>
  );
}
