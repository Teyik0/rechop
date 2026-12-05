import { Button } from "@spice-world/ui/components/button";
import { device } from "@spice-world/ui/lib/device";
import { useRouter } from "@teyik0/furin/link";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import { SettingsCard } from "../../../../components/settings-card";
import { authClient } from "../../../../lib/api";
import { formatDate } from "../../../../lib/format";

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
                name: device(navigator.userAgent),
              });
              if (error) {
                toast.error(error.message ?? "Couldn’t add the passkey.");
                return;
              }
              toast.success("Passkey added.");
              await refresh();
            })
          }
          size="sm"
          variant="outline"
        >
          <PlusIcon data-icon="inline-start" />
          Add Passkey
        </Button>
      }
      className="@3xl/main:col-span-2"
      description="Face ID, Touch ID, Windows Hello or a security key. No password, no code."
      title="Passkeys"
    >
      {passkeys.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          No passkey yet.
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
                  {passkey.name || "Passkey"}
                </span>
                <span
                  className="text-muted-foreground text-xs"
                  suppressHydrationWarning
                >
                  {passkey.backedUp ? "Synced" : "This device only"} · Added{" "}
                  {formatDate(passkey.createdAt)}
                </span>
              </div>
              <ConfirmDelete
                description="You won’t be able to sign in with it anymore."
                kind="passkey"
                name={passkey.name || "this passkey"}
                onConfirm={async () => {
                  const { error } = await authClient.passkey.deletePasskey({
                    id: passkey.id,
                  });
                  if (error) {
                    toast.error(
                      error.message ?? "Couldn’t delete the passkey.",
                    );
                    return;
                  }
                  toast.success("Passkey deleted.");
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
