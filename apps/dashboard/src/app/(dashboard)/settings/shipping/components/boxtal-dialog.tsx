import * as CarrierModel from "@rechop/server/modules/carriers/model";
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
import { useRouter } from "@teyik0/furin/link";
import type { ReactElement } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";

export function BoxtalDialog({ trigger }: { trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <KeysForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function KeysForm({ onDone }: { onDone: () => void }) {
  const { refresh } = useRouter();
  const form = useAppForm({
    defaultValues: { accessKey: "", secretKey: "" },
    validators: { onSubmit: standardSchema(CarrierModel.putBody) },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { error } = await api["carrier-account"].put(value);
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success("Boxtal connected.");
      onDone();
      await refresh();
    },
  });
  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>Connect Boxtal</DialogTitle>
        <DialogDescription>
          On{" "}
          <a
            className="underline underline-offset-4"
            href="https://developer.boxtal.com"
            rel="noreferrer"
            target="_blank"
          >
            developer.boxtal.com
          </a>
          , sign in with your Boxtal account, create an application for the API
          v3 and copy its two keys here. Rechop checks them with Boxtal, then
          keeps the secret one encrypted and never shows it again.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="accessKey">
          {(field) => (
            <field.TextField
              autoComplete="off"
              label="Access Key"
              spellCheck={false}
            />
          )}
        </form.AppField>
        <form.AppField name="secretKey">
          {(field) => (
            <field.TextField
              autoComplete="off"
              label="Secret Key"
              spellCheck={false}
              type="password"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>Connect</SubmitButton>
      </DialogFooter>
    </form>
  );
}
