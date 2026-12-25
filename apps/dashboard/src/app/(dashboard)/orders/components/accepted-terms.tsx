import type * as LegalTextModel from "@rechop/server/modules/legal-texts/model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@rechop/ui/components/dialog";
import { useState, useTransition } from "react";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatDate } from "../../../../lib/format";
import { languageName } from "../../../../lib/locales";
import { LegalPreview } from "../../settings/legal/components/legal-preview";

export function AcceptedTerms({
  byAgent,
  id,
}: {
  byAgent: boolean;
  id: string;
}) {
  const [terms, setTerms] = useState<LegalTextModel.legalTextResult>();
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
        Terms the customer accepted
      </button>
      {byAgent ? (
        <p className="text-muted-foreground mt-2 text-xs">
          Placed by an AI agent the customer connected to their account.
        </p>
      ) : null}
      {terms ? (
        <Dialog onOpenChange={setOpen} open={open}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Accepted Terms</DialogTitle>
              <DialogDescription>
                Version {terms.version} in {languageName(terms.locale)},
                published {formatDate(terms.createdAt)}.
              </DialogDescription>
            </DialogHeader>
            <LegalPreview text={terms.text} />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
