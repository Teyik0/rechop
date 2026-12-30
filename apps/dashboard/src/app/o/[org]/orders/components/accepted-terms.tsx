import type * as LegalModel from "@rechop/server/modules/legal/model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@rechop/ui/components/dialog";
import { useState, useTransition } from "react";

import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatDate, languageName } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { LegalPreview } from "../../settings/legal/components/legal-preview";

export function AcceptedTerms({
  byAgent,
  id,
}: {
  byAgent: boolean;
  id: string;
}) {
  const [terms, setTerms] = useState<LegalModel.legalTextResult>();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const show = () =>
    start(async () => {
      const { data, error } = await api["legal-texts"]({ id }).get();
      if (error) {
        toastProblem(error.value);
        return;
      }
      setTerms(data);
      setOpen(true);
    });
  return (
    <>
      <button
        className="mt-2 text-xs underline decoration-current/30 underline-offset-3 hover:decoration-current disabled:opacity-60"
        disabled={pending}
        onClick={show}
        type="button"
      >
        {m.orders_terms()}
      </button>
      {byAgent ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {m.orders_terms_agent()}
        </p>
      ) : null}
      {terms ? (
        <Dialog onOpenChange={setOpen} open={open}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{m.orders_terms_title()}</DialogTitle>
              <DialogDescription>
                {m.orders_terms_version({
                  date: formatDate(terms.createdAt),
                  language: languageName(terms.locale),
                  version: terms.version,
                })}
              </DialogDescription>
            </DialogHeader>
            <LegalPreview text={terms.text} />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
