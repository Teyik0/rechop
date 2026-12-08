import * as LocaleModel from "@spice-world/server/modules/locales/model";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@spice-world/ui/components/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@spice-world/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@spice-world/ui/components/field";
import { useRouter } from "@teyik0/furin/link";
import { useTransition } from "react";
import { toast } from "sonner";

import { api } from "../lib/api";
import { languageName, useLocales } from "../lib/locales";
import { useAsk } from "./chat";
import { ConfirmDelete } from "./confirm-delete";
import { toastProblem } from "./toaster";

type Locale = LocaleModel.localeResult;

function statusOf({ enabled, isDefault }: Locale) {
  if (isDefault) {
    return "Default";
  }
  return enabled ? "Live" : "Not live";
}

function LanguageRow({
  language,
  onClose,
}: {
  language: Locale;
  onClose: () => void;
}) {
  const { refresh } = useRouter();
  const ask = useAsk();
  const [pending, startTransition] = useTransition();
  const name = languageName(language.code);
  const update = (body: LocaleModel.patchBody, done: string) =>
    startTransition(async () => {
      const { error } = await api.locales({ code: language.code }).patch(body);
      if (error) {
        if ("code" in error.value && error.value.code === "LOCALE_INCOMPLETE") {
          toast.error(error.value.detail, {
            duration: 15_000,
            action: {
              label: "Translate with AI",
              onClick: () => {
                onClose();
                ask(
                  `Translate the catalog into ${name} (${language.code}), then put ${name} live. The store said: "${error.value.detail}"`,
                );
              },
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
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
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
                update({ isDefault: true }, `${name} is now the default.`)
              }
              size="sm"
              variant="ghost"
            >
              Make Default
            </Button>
          ) : null}
          <Button
            disabled={pending}
            onClick={() =>
              update(
                { enabled: !language.enabled },
                language.enabled ? `${name} is offline.` : `${name} is live.`,
              )
            }
            size="sm"
            variant="outline"
          >
            {language.enabled ? "Take Offline" : "Go Live"}
          </Button>
          {language.enabled ? null : (
            <ConfirmDelete
              aria-label={`Delete ${name}`}
              description="Every translation written in this language is deleted with it. This cannot be undone."
              disabled={pending}
              kind="Language"
              name={name}
              onConfirm={async () => {
                const { error } = await api
                  .locales({ code: language.code })
                  .delete();
                if (error) {
                  toastProblem(error.value);
                  return;
                }
                toast.success(`${name} deleted.`);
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
      <FieldLabel htmlFor="add-language">Add a Language</FieldLabel>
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
              `${languageName(code)} added. Translate the catalog, then take it live.`,
            );
            await refresh();
          });
        }}
        value={null}
      >
        <ComboboxInput id="add-language" placeholder="Search languages…" />
        <ComboboxContent>
          <ComboboxEmpty>No language found.</ComboboxEmpty>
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
      <FieldDescription>
        It starts offline: translate every product, category, attribute and
        collection, then take it live.
      </FieldDescription>
    </Field>
  );
}

export function LanguagesDialog({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const { locales } = useLocales();
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Languages</DialogTitle>
          <DialogDescription>
            The store shows the default language; every live language is
            complete and served by the API and to shopping agents. Prices, stock
            and images are shared; names and descriptions are translated.
          </DialogDescription>
        </DialogHeader>
        <ul aria-label="Languages" className="divide-y border-y">
          {locales.map((language) => (
            <LanguageRow
              key={language.code}
              language={language}
              onClose={() => onOpenChange(false)}
            />
          ))}
        </ul>
        <AddLanguage />
      </DialogContent>
    </Dialog>
  );
}
