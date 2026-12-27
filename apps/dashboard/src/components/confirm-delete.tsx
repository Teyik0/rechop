import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@rechop/ui/components/alert-dialog";
import { Button } from "@rechop/ui/components/button";
import type { ComponentProps } from "react";
import { useTransition } from "react";

import { m } from "../paraglide/messages";

export function ConfirmDelete({
  action,
  description,
  name,
  onConfirm,
  ...button
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
  action: string;
  description: string;
  name: string;
  onConfirm: () => Promise<void>;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={<Button type="button" variant="destructive" {...button} />}
      >
        {m.common_delete()}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{m.common_delete_title({ name })}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {m.common_cancel()}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={() => startTransition(onConfirm)}
            variant="destructive"
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
