import type * as CustomerModel from "@rechop/server/modules/customers/model";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@rechop/ui/components/alert-dialog";
import { Button } from "@rechop/ui/components/button";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { useRouter } from "@teyik0/furin/link";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { customerName } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

const same = (typed: string, email: string) =>
  typed.trim().toLowerCase() === email.toLowerCase();

export function ForgetCustomer({
  customer,
  isOwner,
}: {
  customer: CustomerModel.customerResult;
  isOwner: boolean;
}) {
  const { refresh } = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const { email } = customer;
  if (!(customer.forgettable && email)) {
    return null;
  }

  const forget = () =>
    startTransition(async () => {
      const { data, error } = await api
        .customers({ id: customer.id })
        .delete({ email: typed });
      if (error) {
        toastProblem(error.value);
        return;
      }
      setOpen(false);
      if (data.notified) {
        toast.success(m.customers_forgotten());
      } else {
        toast.warning(m.customers_forgotten_unnotified());
      }
      await refresh();
    });

  return (
    <SettingsCard
      action={
        <AlertDialog
          onOpenChange={(next) => {
            setOpen(next);
            setTyped("");
          }}
          open={open}
        >
          <AlertDialogTrigger
            render={
              <Button
                disabled={!isOwner}
                size="sm"
                type="button"
                variant="destructive"
              />
            }
          >
            {m.customers_forget()}
          </AlertDialogTrigger>
          <AlertDialogContent>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (same(typed, email)) {
                  forget();
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {m.customers_forget_title({ name: customerName(customer) })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {m.customers_forget_intro()}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <dl className="grid gap-3 text-sm">
                <div className="grid gap-1">
                  <dt className="font-medium">
                    {m.customers_forget_erased_title()}
                  </dt>
                  <dd className="text-muted-foreground">
                    {m.customers_forget_erased()}
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="font-medium">
                    {m.customers_forget_kept_title()}
                  </dt>
                  <dd className="text-muted-foreground">
                    {m.customers_forget_kept()}
                  </dd>
                </div>
              </dl>
              <div className="grid gap-2">
                <Label htmlFor={inputId}>
                  {m.customers_forget_type({ email })}
                </Label>
                <Input
                  autoComplete="off"
                  disabled={pending}
                  id={inputId}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder={email}
                  spellCheck={false}
                  type="email"
                  value={typed}
                />
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>
                  {m.common_cancel()}
                </AlertDialogCancel>
                <Button
                  disabled={pending || !same(typed, email)}
                  type="submit"
                  variant="destructive"
                >
                  {m.customers_forget_confirm()}
                </Button>
              </AlertDialogFooter>
            </form>
          </AlertDialogContent>
        </AlertDialog>
      }
      description={
        isOwner ? m.customers_forget_note() : m.customers_forget_owner_only()
      }
      title={m.customers_forget_section()}
    />
  );
}
