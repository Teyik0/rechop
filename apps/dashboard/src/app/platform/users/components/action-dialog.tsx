import * as PlatformModel from "@rechop/server/modules/platform/model";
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
import { FieldError } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useRouter } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useState } from "react";

interface Confirmation {
  action: string;
  asksReason?: boolean;
  children: ReactNode;
  onConfirm: (body: PlatformModel.reasonBody) => Promise<string | undefined>;
  title: string;
}

export function ActionDialog({
  disabled,
  ...confirmation
}: Confirmation & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={<Button disabled={disabled} size="sm" variant="outline" />}
      >
        {confirmation.action}…
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <ConfirmForm {...confirmation} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

const reasonSchema = standardSchema(PlatformModel.reasonBody);

function ConfirmForm({
  action,
  asksReason = false,
  children,
  onConfirm,
  onDone,
  title,
}: Confirmation & { onDone: () => void }) {
  const { refresh } = useRouter();
  const [{ error }, onSubmit] = useActionResult(
    async (body: PlatformModel.reasonBody) => {
      const failure = await onConfirm(body);
      if (!failure) {
        onDone();
      }
      await refresh();
      return failure;
    },
  );
  const form = useAppForm({
    defaultValues: { reason: "" },
    validators: asksReason ? { onSubmit: reasonSchema } : {},
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="grid gap-2">{children}</DialogDescription>
      </DialogHeader>
      {asksReason ? (
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label="Reason, Kept in Our Logs"
              placeholder="Lost phone, called back on the number we had"
              rows={2}
            />
          )}
        </form.AppField>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton variant={asksReason ? "destructive" : "default"}>
          {action}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
