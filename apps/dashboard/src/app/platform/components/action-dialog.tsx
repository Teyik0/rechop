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

export const REASON_LABEL = "Reason, Kept in Our Logs";

export interface Confirmation {
  action: string;
  asksReason?: boolean;
  children: ReactNode;
  destructive?: boolean;
  onConfirm: (body: PlatformModel.reasonBody) => Promise<string | undefined>;
  onConfirmed?: () => Promise<unknown>;
  reasonExample?: string;
  title: string;
}

export function ActionDialog({
  disabled,
  trigger,
  ...confirmation
}: Confirmation & { disabled?: boolean; trigger?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={<Button disabled={disabled} size="sm" variant="outline" />}
      >
        {trigger ?? confirmation.action}…
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <ConfirmForm {...confirmation} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  onClose,
  ...confirmation
}: Confirmation & { onClose: () => void }) {
  return (
    <Dialog onOpenChange={(open) => (open ? null : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <ConfirmForm {...confirmation} onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}

const reasonSchema = standardSchema(PlatformModel.reasonBody);

function ConfirmForm({
  action,
  asksReason = false,
  children,
  destructive = false,
  onConfirm,
  onConfirmed,
  onDone,
  reasonExample,
  title,
}: Confirmation & { onDone: () => void }) {
  const { invalidatePrefetch, refresh } = useRouter();
  const [{ error }, onSubmit] = useActionResult(
    async (body: PlatformModel.reasonBody) => {
      const failure = await onConfirm(body);
      invalidatePrefetch("/platform", "layout");
      if (!failure) {
        await onConfirmed?.();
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
              label={REASON_LABEL}
              placeholder={reasonExample}
              required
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
        <SubmitButton variant={destructive ? "destructive" : "default"}>
          {action}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
