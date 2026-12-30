import { MAX_LEGAL_TEXT } from "@rechop/server/modules/legal/constants";
import * as LegalModel from "@rechop/server/modules/legal/model";
import { Button } from "@rechop/ui/components/button";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rechop/ui/components/tabs";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../../components/chat";
import { SettingsCard } from "../../../../../../components/settings-card";
import { toastProblem } from "../../../../../../components/toaster";
import { api } from "../../../../../../lib/api";
import {
  formatCount,
  formatDate,
  languageName,
} from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import { LegalPreview } from "./legal-preview";
import { editedText, textFormTool } from "./text-chat-form";

const textForm = standardSchema(
  t.Object({
    text: t.With(LegalModel.text, {
      error: () => m.rules_legal_text({ max: formatCount(MAX_LEGAL_TEXT) }),
    }),
  }),
);

export function TextEditor({
  canManage,
  draft,
  kind,
  locale,
  published,
  title,
}: Pick<LegalModel.publishBody, "kind" | "locale"> & {
  canManage: boolean;
  draft: { language: string; text: string } | null;
  published: LegalModel.legalTextResult | null;
  title: string;
}) {
  const { refresh } = useRouter();
  const [tab, setTab] = useState("write");
  const form = useAppForm({
    defaultValues: { text: published?.text ?? draft?.text ?? "" },
    validators: { onSubmit: textForm },
    onSubmitInvalid: (submit) => {
      setTab("write");
      focusFirstError(submit);
    },
    onSubmit: async ({ value }) => {
      const { data, error } = await api["legal-texts"].post(
        { kind, locale, text: value.text },
        { headers: { "x-version": published?.version ?? 0 } },
      );
      if (error) {
        toastProblem(
          error.status === 409
            ? {
                detail: m.legal_text_outdated(),
              }
            : error.value,
        );
        return;
      }
      toast.success(
        data.version === published?.version
          ? m.legal_text_unchanged()
          : m.legal_text_published({ version: data.version }),
      );
      await refresh();
    },
  });
  const toForm = useCallback(
    (fields: Parameters<typeof editedText>[1]) => ({
      text: editedText(form.getFieldValue("text"), fields),
    }),
    [form],
  );
  const recap = useCallback(
    () => ({ kind, locale, ...form.state.values }),
    [form, kind, locale],
  );
  const aiFilled = useChatForm(form, {
    ...textFormTool,
    toForm,
    recap,
    enabled: canManage,
  });

  return (
    <form {...submitOnce(form)} noValidate>
      <SettingsCard
        action={
          canManage && draft ? (
            <Button
              onClick={() => form.setFieldValue("text", draft.text)}
              size="sm"
              type="button"
              variant="outline"
            >
              {published ? m.legal_draft_again() : m.legal_draft_reset()}
            </Button>
          ) : undefined
        }
        description={
          published
            ? m.legal_text_version({
                date: formatDate(published.createdAt),
                version: published.version,
              })
            : m.legal_text_unpublished()
        }
        footer={
          canManage ? (
            <>
              <span>{m.legal_text_applies()}</span>
              <SubmitButton size="sm">
                {published ? m.legal_publish_new() : m.legal_publish()}
              </SubmitButton>
            </>
          ) : (
            <span>{m.legal_text_owner()}</span>
          )
        }
        title={m.legal_text_in({ language: languageName(locale), title })}
      >
        <div className="grid gap-4 border-t px-4 py-5">
          <p
            className="border-warning/40 bg-warning/10 rounded-lg border px-3 py-2.5 text-sm text-pretty"
            role="note"
          >
            {[
              m.legal_draft_notice(),
              kind === "TERMS" ? m.legal_terms_notice() : "",
              draft && draft.language !== locale
                ? m.legal_draft_other({
                    draft: languageName(draft.language),
                    language: languageName(locale),
                  })
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
          <Tabs onValueChange={setTab} value={tab}>
            <TabsList>
              <TabsTrigger value="write">{m.legal_write()}</TabsTrigger>
              <TabsTrigger value="preview">{m.legal_preview()}</TabsTrigger>
            </TabsList>
            <TabsContent value="write">
              <fieldset disabled={!canManage}>
                <form.AppField name="text">
                  {(field) => (
                    <field.TextareaField
                      className="max-h-[70dvh] min-h-96 text-sm leading-relaxed"
                      description={m.legal_text_note()}
                      label={
                        <>
                          {m.legal_text()}
                          <AiFilled when={aiFilled.has("text")} />
                        </>
                      }
                      maxLength={MAX_LEGAL_TEXT}
                      required
                    />
                  )}
                </form.AppField>
              </fieldset>
            </TabsContent>
            <TabsContent value="preview">
              <form.Subscribe selector={({ values }) => values.text}>
                {(text) => <LegalPreview text={text} />}
              </form.Subscribe>
            </TabsContent>
          </Tabs>
        </div>
      </SettingsCard>
    </form>
  );
}
