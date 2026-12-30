import type * as StoreModel from "@rechop/server/modules/stores/model";
import { AddressInput } from "@rechop/ui/components/address-input";
import { useLocale } from "@teyik0/furin";
import type { ComponentProps } from "react";
import { useId } from "react";

import { FormField } from "../../../components/form";
import { useShopper } from "../../../components/shopper";
import { Input } from "../../../components/ui/input";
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
  const { rechop } = useShopper();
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
        read={async (placeId, session) => {
          const { data } = await rechop.account.addresses.read({
            placeId,
            language: locale,
            session,
          });
          return data;
        }}
        render={<Input />}
        suggest={async (typed, session) => {
          const { data } = await rechop.account.addresses.suggest({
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
