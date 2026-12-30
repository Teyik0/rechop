import * as StoreModel from "@rechop/server/modules/stores/model";
import { Button } from "@rechop/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import { FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import type { ReactElement } from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../../../components/toaster";
import { api } from "../../../../../../lib/api";
import { m } from "../../../../../../paraglide/messages";

type Store = StoreModel.storeListItem;

const contactForm = standardSchema(
  t.Object({
    contactEmail: t.With(StoreModel.emailAddress, {
      error: () => m.rules_contact_email(),
    }),
  }),
);

export function ContactDialog({
  store,
  trigger,
}: {
  store: Store;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <ContactForm onDone={() => setOpen(false)} store={store} />
      </DialogContent>
    </Dialog>
  );
}

function ContactForm({
  onDone,
  store: latest,
}: {
  onDone: () => void;
  store: Store;
}) {
  const [store] = useState(latest);
  const [removing, startRemoving] = useTransition();
  const save = async (contactEmail: string | null) => {
    const { error } = await api
      .stores({ storeId: store.id })
      .patch({ contactEmail }, { headers: { "x-version": store.version } });
    if (error) {
      toastProblem(error.value);
      return;
    }
    toast.success(
      contactEmail ? m.settings_reply_saved() : m.settings_reply_removed(),
    );
    onDone();
  };
  const form = useAppForm({
    defaultValues: { contactEmail: store.contactEmail ?? "" },
    validators: { onSubmit: contactForm },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => await save(value.contactEmail),
  });
  const remove = () => {
    if (!form.state.isSubmitting) {
      startRemoving(() => save(null));
    }
  };
  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>{m.settings_reply_title()}</DialogTitle>
        <DialogDescription>{m.settings_reply_detail()}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="contactEmail">
          {(field) => (
            <field.TextField
              autoComplete="email"
              label={m.settings_reply_email()}
              placeholder={m.settings_reply_placeholder()}
              required
              type="email"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        {store.contactEmail ? (
          <Button
            className="sm:mr-auto"
            disabled={removing}
            onClick={remove}
            type="button"
            variant="ghost"
          >
            {m.common_remove()}
          </Button>
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton disabled={removing}>
          {m.settings_reply_save()}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
