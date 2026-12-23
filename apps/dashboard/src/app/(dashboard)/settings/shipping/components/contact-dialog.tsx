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
import type { ReactElement } from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";

type Store = StoreModel.storeListItem;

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
      contactEmail ? "Reply address saved." : "Reply address removed.",
    );
    onDone();
  };
  const form = useAppForm({
    defaultValues: { contactEmail: store.contactEmail ?? "" },
    validators: { onSubmit: standardSchema(StoreModel.contactForm) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => await save(value.contactEmail),
  });
  const remove = () => {
    if (!form.state.isSubmitting) {
      startRemoving(() => save(null));
    }
  };
  return (
    <form action={submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>Reply Address</DialogTitle>
        <DialogDescription>
          Order emails leave from noreply@rechop.app. This is where your
          customers’ replies go, and it shows at the bottom of each order email.
          Without one, they go to the email of your business on Settings ›
          Legal.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="contactEmail">
          {(field) => (
            <field.TextField
              autoComplete="email"
              label="Email"
              placeholder="hello@your-shop.com"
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
            Remove
          </Button>
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton disabled={removing}>Save Address</SubmitButton>
      </DialogFooter>
    </form>
  );
}
