import * as LocaleModel from "@rechop/server/modules/locales/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@rechop/ui/components/field";
import { useRouter } from "@teyik0/furin/link";
import { useTransition } from "react";
import { toast } from "sonner";

import { useAsk } from "../../../../../components/chat";
import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { SettingsCard } from "../../../../../components/settings-card";
import { problemLines, toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { languageName } from "../../../../../lib/format";
import { useLocales } from "../../../../../lib/locales";
import { m } from "../../../../../paraglide/messages";

type Locale = LocaleModel.localeResult;

function statusOf({ enabled, isDefault }: Locale) {
  if (isDefault) {
    return m.settings_language_default();
  }
  return enabled ? m.settings_language_live() : m.settings_language_not_live();
}

function LanguageRow({ language }: { language: Locale }) {
  const { refresh } = useRouter();
  const ask = useAsk();
  const [pending, startTransition] = useTransition();
  const name = languageName(language.code);
  const update = (body: LocaleModel.patchBody, done: string) =>
    startTransition(async () => {
      const { error } = await api.locales({ code: language.code }).patch(body);
      if (error) {
        if ("code" in error.value && error.value.code === "LOCALE_INCOMPLETE") {
          const detail = problemLines(error.value).join(" ");
          toast.error(detail, {
            duration: 15_000,
            action: {
              label: m.settings_language_translate(),
              onClick: () =>
                ask(
                  m.settings_language_prompt({
                    code: language.code,
                    detail,
                    language: name,
                  }),
                ),
            },
          });
          return;
        }
        toastProblem(error.value);
        return;
      }
      toast.success(done);
      await refresh();
    });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
      <span className="flex min-w-0 flex-1 items-baseline gap-2 font-medium">
        {name}
        <span className="text-muted-foreground font-mono text-xs uppercase">
          {language.code}
        </span>
      </span>
      <Badge variant={language.enabled ? "secondary" : "outline"}>
        {statusOf(language)}
      </Badge>
      {language.isDefault ? null : (
        <div className="flex gap-1">
          {language.enabled ? (
            <Button
              disabled={pending}
              onClick={() =>
                update(
                  { isDefault: true },
                  m.settings_language_made_default({ language: name }),
                )
              }
              size="sm"
              variant="ghost"
            >
              {m.settings_language_make_default()}
            </Button>
          ) : null}
          <Button
            disabled={pending}
            onClick={() =>
              update(
                { enabled: !language.enabled },
                language.enabled
                  ? m.settings_language_went_offline({ language: name })
                  : m.settings_language_went_live({ language: name }),
              )
            }
            size="sm"
            variant="outline"
          >
            {language.enabled
              ? m.settings_language_take_offline()
              : m.settings_language_go_live()}
          </Button>
          {language.enabled ? null : (
            <ConfirmDelete
              action={m.settings_language_delete()}
              aria-label={m.settings_language_delete_name({ language: name })}
              description={m.settings_language_delete_detail()}
              disabled={pending}
              name={name}
              onConfirm={async () => {
                const { error } = await api
                  .locales({ code: language.code })
                  .delete();
                if (error) {
                  toastProblem(error.value);
                  return;
                }
                toast.success(m.settings_language_deleted({ language: name }));
                await refresh();
              }}
              size="sm"
            />
          )}
        </div>
      )}
    </li>
  );
}

function AddLanguage() {
  const { refresh } = useRouter();
  const { locales } = useLocales();
  const [pending, startTransition] = useTransition();
  const offered = (
    Object.keys(LocaleModel.LANGUAGES) as LocaleModel.languageCode[]
  )
    .filter((code) => !locales.some((language) => language.code === code))
    .toSorted((a, b) => languageName(a).localeCompare(languageName(b)));
  return (
    <Field>
      <FieldLabel htmlFor="add-language">
        {m.settings_language_add()}
      </FieldLabel>
      <Combobox
        disabled={pending || !offered.length}
        items={offered}
        itemToStringLabel={languageName}
        onValueChange={(picked: string | null) => {
          const code = offered.find((offer) => offer === picked);
          if (!code) {
            return;
          }
          startTransition(async () => {
            const { error } = await api.locales.post({ code });
            if (error) {
              toastProblem(error.value);
              return;
            }
            toast.success(
              m.settings_language_added({ language: languageName(code) }),
            );
            await refresh();
          });
        }}
        value={null}
      >
        <ComboboxInput
          id="add-language"
          placeholder={m.settings_languages_search()}
        />
        <ComboboxContent>
          <ComboboxEmpty>{m.settings_language_none()}</ComboboxEmpty>
          <ComboboxList>
            {(code: string) => (
              <ComboboxItem key={code} value={code}>
                {languageName(code)}
                <span className="text-muted-foreground ml-auto font-mono text-xs uppercase">
                  {code}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <FieldDescription>{m.settings_language_add_note()}</FieldDescription>
    </Field>
  );
}

export function LanguagesCard() {
  const { locales } = useLocales();
  return (
    <SettingsCard
      description={m.settings_languages_note()}
      title={m.settings_languages()}
    >
      <ul aria-label={m.settings_languages()} className="divide-y border-t">
        {locales.map((language) => (
          <LanguageRow key={language.code} language={language} />
        ))}
      </ul>
      <div className="border-t px-4 py-4">
        <AddLanguage />
      </div>
    </SettingsCard>
  );
}
