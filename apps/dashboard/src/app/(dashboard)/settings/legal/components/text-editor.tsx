import { MAX_LEGAL_TEXT } from "@rechop/server/modules/legal-texts/constants";
import * as LegalTextModel from "@rechop/server/modules/legal-texts/model";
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

import { AiFilled, useChatForm } from "../../../../../components/chat";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatDate } from "../../../../../lib/format";
import { languageName } from "../../../../../lib/locales";
import { DRAFT_NOTICE, TERMS_NOTICE } from "../constants";
import { LegalPreview } from "./legal-preview";
import { editedText, textFormTool } from "./text-chat-form";

const textForm = standardSchema(t.Object({ text: LegalTextModel.text }));

export function TextEditor({
  canManage,
  draft,
  kind,
  locale,
  published,
  title,
}: Pick<LegalTextModel.publishBody, "kind" | "locale"> & {
  canManage: boolean;
  draft: { language: string; text: string } | null;
  published: LegalTextModel.legalTextResult | null;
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
                detail:
                  "Another version was published in the meantime. Copy your text, reload the page, then publish it again.",
              }
            : error.value,
        );
        return;
      }
      toast.success(
        data.version === published?.version
          ? "Nothing changed: this version is already published."
          : `Version ${data.version} published.`,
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
              {published ? "Start Again from the Draft" : "Reset the Draft"}
            </Button>
          ) : undefined
        }
        description={
          published
            ? `Version ${published.version}, published ${formatDate(published.createdAt)}. A published version never changes: each order keeps the one its customer accepted.`
            : "Not published yet."
        }
        footer={
          canManage ? (
            <>
              <span>Applies at once to every store in this language.</span>
              <SubmitButton size="sm">
                {published ? "Publish a New Version" : "Publish"}
              </SubmitButton>
            </>
          ) : (
            <span>Only owners publish the legal texts.</span>
          )
        }
        title={`${title} in ${languageName(locale)}`}
      >
        <div className="grid gap-4 border-t px-4 py-5">
          <p
            className="border-warning/40 bg-warning/10 rounded-lg border px-3 py-2.5 text-sm text-pretty"
            role="note"
          >
            {DRAFT_NOTICE}
            {kind === "TERMS" ? TERMS_NOTICE : null}
            {draft && draft.language !== locale
              ? ` There is no draft in ${languageName(locale)}: this one is in ${languageName(draft.language)}, translate it first.`
              : null}
          </p>
          <Tabs onValueChange={setTab} value={tab}>
            <TabsList>
              <TabsTrigger value="write">Write</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>
            <TabsContent value="write">
              <fieldset disabled={!canManage}>
                <form.AppField name="text">
                  {(field) => (
                    <field.TextareaField
                      className="max-h-[70dvh] min-h-96 text-sm leading-relaxed"
                      description="An empty line starts a new paragraph. A line that starts with ## is a heading."
                      label={
                        <>
                          Text
                          <AiFilled when={aiFilled.has("text")} />
                        </>
                      }
                      maxLength={MAX_LEGAL_TEXT}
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
