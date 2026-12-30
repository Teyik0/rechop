import { Button } from "@rechop/ui/components/button";
import { device } from "@rechop/ui/lib/device";
import { useRouter } from "@teyik0/furin/link";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { SettingsCard } from "../../../../../components/settings-card";
import { authClient } from "../../../../../lib/api";
import { formatDate } from "../../../../../lib/format";
import { passkeyFailure } from "../../../../../lib/passkey-failure";
import { m } from "../../../../../paraglide/messages";

export type Passkey = NonNullable<
  Awaited<ReturnType<typeof authClient.passkey.listUserPasskeys>>["data"]
>[number];

export function PasskeysCard({ passkeys }: { passkeys: Passkey[] }) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <SettingsCard
      action={
        <Button
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const { error } = await authClient.passkey.addPasskey({
                name: device(navigator.userAgent, m.account_passkey()),
              });
              if (error) {
                toast.error(
                  passkeyFailure(error, m.account_passkey_add_failed()),
                );
                return;
              }
              toast.success(m.account_passkey_added());
              await refresh();
            })
          }
          size="sm"
          variant="outline"
        >
          <PlusIcon data-icon="inline-start" />
          {m.account_passkey_add()}
        </Button>
      }
      className="@3xl/main:col-span-2"
      description={m.account_passkeys_hint()}
      title={m.account_passkeys()}
    >
      {passkeys.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          {m.account_passkeys_none()}
        </p>
      ) : (
        <ul className="divide-y border-t">
          {passkeys.map((passkey) => (
            <li className="flex items-center gap-3 px-4 py-3" key={passkey.id}>
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <KeyRoundIcon className="size-4" />
              </span>
              <div className="grid min-w-0 flex-1 text-sm">
                <span className="truncate font-medium">
                  {passkey.name || m.account_passkey()}
                </span>
                <span
                  className="text-muted-foreground text-xs"
                  suppressHydrationWarning
                >
                  {(passkey.backedUp
                    ? m.account_passkey_synced
                    : m.account_passkey_local)({
                    date: formatDate(passkey.createdAt),
                  })}
                </span>
              </div>
              <ConfirmDelete
                action={m.account_passkey_delete()}
                description={m.account_passkey_delete_hint()}
                name={passkey.name || m.account_passkey_this()}
                onConfirm={async () => {
                  const { error } = await authClient.passkey.deletePasskey({
                    id: passkey.id,
                  });
                  if (error) {
                    toast.error(
                      error.message ?? m.account_passkey_delete_failed(),
                    );
                    return;
                  }
                  toast.success(m.account_passkey_deleted());
                  await refresh();
                }}
                size="sm"
              />
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
