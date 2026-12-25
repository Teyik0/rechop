import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Button } from "@rechop/ui/components/button";
import { useRouter } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useTransition } from "react";
import { toast } from "sonner";

import { Panel } from "../../../../components/panel";
import { problemLines, toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatList } from "../../../../lib/format";
import { ActionDialog } from "../../components/action-dialog";

const EXAMPLE = "Lost phone, called back on the number we had";

export function UserActions({ sheet }: { sheet: PlatformModel.userSheet }) {
  const { user } = sheet;
  if (user.admin) {
    return (
      <Panel title="Account">
        <Row
          description="Nobody can change this account from here."
          title="Rechop Team"
        />
      </Panel>
    );
  }
  return (
    <Panel title="Account">
      <div className="divide-y">
        {user.blocked ? null : <SignOut user={user} />}
        <ResetTwoFactor user={user} />
        {user.blocked ? (
          <Unblock user={user} />
        ) : (
          <Block onlyOwnerOf={sheet.onlyOwnerOf} user={user} />
        )}
      </div>
    </Panel>
  );
}

function Row({
  children,
  description,
  title,
}: {
  children?: ReactNode;
  description: string;
  title: string;
}) {
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="grid flex-1 gap-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-muted-foreground text-sm text-pretty">
          {description}
        </p>
      </div>
      {children}
    </div>
  );
}

interface Target {
  user: PlatformModel.user;
}

const nameOf = ({ email, name }: PlatformModel.user) => name || email;

function SignOut({ user }: Target) {
  return (
    <Row
      description="Closes every session and disconnects their assistants."
      title="Sign Out Everywhere"
    >
      <ActionDialog
        action="Sign Out"
        onConfirm={async () => {
          const { error } = await api.platform
            .users({ id: user.id })
            .sessions.delete();
          if (error) {
            return problemLines(error.value).join(" ");
          }
          toast.success(`${nameOf(user)} is signed out everywhere.`);
        }}
        title={`Sign ${nameOf(user)} Out Everywhere?`}
      >
        They sign in again on each device, and connect their assistants again.
        The API keys they created keep working.
      </ActionDialog>
    </Row>
  );
}

function ResetTwoFactor({ user }: Target) {
  return (
    <Row
      description={
        user.twoFactorEnabled
          ? "For a lost phone. They set it up again at their next sign-in."
          : "Two-factor is off: there is nothing to reset."
      }
      title="Reset 2FA"
    >
      <ActionDialog
        action="Reset 2FA"
        asksReason
        destructive
        disabled={!user.twoFactorEnabled}
        onConfirm={async (body) => {
          const { data, error } = await api.platform
            .users({ id: user.id })
            ["two-factor"].delete(body);
          if (error) {
            return problemLines(error.value).join(" ");
          }
          if (data.emailed) {
            toast.success(`Two-factor reset. We emailed ${user.email}.`);
          } else {
            toast.warning(
              `Two-factor reset, but the email did not leave. Tell ${nameOf(user)} yourself.`,
            );
          }
        }}
        reasonExample={EXAMPLE}
        title={`Reset the 2FA of ${nameOf(user)}?`}
      >
        <span className="text-foreground font-medium">
          Did you check who is asking? Call them back on a number you already
          had.
        </span>
        <span>
          They are signed out everywhere, their assistants are disconnected, and
          the API keys they created stop until two-factor is on again. Their
          passkeys keep working. We email {user.email}.
        </span>
      </ActionDialog>
    </Row>
  );
}

function Block({
  onlyOwnerOf,
  user,
}: Target & Pick<PlatformModel.userSheet, "onlyOwnerOf">) {
  return (
    <Row
      description="They can no longer sign in, here or in any shop. Their stores keep selling."
      title="Block"
    >
      <ActionDialog
        action="Block"
        asksReason
        destructive
        onConfirm={async (body) => {
          const { error } = await api.platform
            .users({ id: user.id })
            .block.put(body);
          if (error) {
            return problemLines(error.value).join(" ");
          }
          toast.success(`${nameOf(user)} is blocked.`);
        }}
        reasonExample={EXAMPLE}
        title={`Block ${nameOf(user)}?`}
      >
        {onlyOwnerOf.length ? (
          <span className="text-foreground font-medium">
            Only owner of {formatList(onlyOwnerOf)}. Nobody else can manage its
            team or payments, and its stores keep selling.
          </span>
        ) : null}
        <span>
          They are signed out everywhere and can no longer sign in, here or in
          any shop. Their assistants are disconnected, and the API keys they
          created stop until you unblock them.
        </span>
      </ActionDialog>
    </Row>
  );
}

function Unblock({ user }: Target) {
  const { invalidatePrefetch, refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Row
      description="They can sign in again once unblocked, and their API keys work again."
      title="Blocked"
    >
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error } = await api.platform
              .users({ id: user.id })
              .block.delete();
            if (error) {
              toastProblem(error.value);
              return;
            }
            toast.success(`${nameOf(user)} is unblocked.`);
            invalidatePrefetch("/platform", "layout");
            await refresh();
          })
        }
        size="sm"
        variant="outline"
      >
        Unblock
      </Button>
    </Row>
  );
}
