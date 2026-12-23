import type { country } from "@rechop/server/modules/stores/model";
import { AddressInput } from "@rechop/ui/components/address-input";
import { useLocale } from "@teyik0/furin";
import type { ComponentProps } from "react";
import { useId } from "react";

import { FormField } from "../../../components/form";
import { Input } from "../../../components/ui/input";
import { m } from "../../../paraglide/messages";

export function Street({
  errors,
  invalid,
  ...input
}: Pick<
  ComponentProps<typeof AddressInput>,
  "mapsKey" | "name" | "onBlur" | "onPick" | "onValueChange" | "value"
> & {
  country: country;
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
        language={() => locale}
        placeholder={m.checkout_street_placeholder()}
        popupClassName="rounded-none"
        render={<Input />}
      />
    </FormField>
  );
}
