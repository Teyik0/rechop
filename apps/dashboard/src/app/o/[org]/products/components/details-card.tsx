import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { FieldGroup } from "@rechop/ui/components/field";
import { withFieldGroup } from "@rechop/ui/components/form";
import type { ReactNode } from "react";

import { AiFilled } from "../../../../../components/chat";
import { RequiredNote } from "../../../../../components/required-note";
import { typedName } from "../../../../../lib/format";
import type { Texts } from "../../../../../lib/locales";
import { useLocales } from "../../../../../lib/locales";
import { m } from "../../../../../paraglide/messages";

type Text = ProductModel.productTranslation;

export const DetailsCard = withFieldGroup({
  defaultValues: {} as Texts<Text>,
  props: {
    noun: "product" as "product" | "pack",
    shown: "en" as languageCode,
    aiFilled: false,
    languageSwitch: null as ReactNode,
    placeholder: (_code: languageCode, _key: keyof Text): string | undefined =>
      undefined,
    onText: (() => undefined) as (
      code: languageCode,
      key: keyof Text,
      text: string,
    ) => void,
  },
  render: function Render({
    group,
    noun,
    shown,
    aiFilled,
    languageSwitch,
    placeholder,
    onText,
  }) {
    const { locales } = useLocales();
    const nameHint =
      noun === "pack" ? m.products_name_hint_pack : m.products_name_hint;
    const label = (text: string) => (
      <>
        {text}
        <AiFilled when={aiFilled} />
      </>
    );
    return (
      <Card>
        <CardHeader>
          <CardTitle>{m.products_details()}</CardTitle>
          <CardDescription>{m.products_details_hint()}</CardDescription>
          <CardAction>{languageSwitch}</CardAction>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <RequiredNote />
            {locales.map((language) => (
              <fieldset
                className="grid gap-4"
                hidden={language.code !== shown}
                key={language.code}
                lang={language.code}
              >
                <group.AppField name={`${language.code}.name`}>
                  {(field) => (
                    <field.TextField
                      autoComplete="off"
                      description={
                        language.enabled
                          ? nameHint()
                          : m.products_language_optional()
                      }
                      label={label(m.common_name())}
                      onChange={(event) =>
                        onText(
                          language.code,
                          "name",
                          typedName(event.target.value),
                        )
                      }
                      placeholder={placeholder(language.code, "name")}
                      required={language.enabled}
                      spellCheck={false}
                      value={field.state.value ?? ""}
                    />
                  )}
                </group.AppField>
                <group.AppField name={`${language.code}.description`}>
                  {(field) => (
                    <field.TextareaField
                      className="min-h-40"
                      label={label(m.common_description())}
                      onChange={(event) =>
                        onText(language.code, "description", event.target.value)
                      }
                      placeholder={placeholder(language.code, "description")}
                      required={language.enabled}
                      value={field.state.value ?? ""}
                    />
                  )}
                </group.AppField>
              </fieldset>
            ))}
          </FieldGroup>
        </CardContent>
      </Card>
    );
  },
});
