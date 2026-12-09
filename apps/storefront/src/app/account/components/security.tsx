import type { sessionItem } from "@spice-world/server/modules/users/model";
import { device } from "@spice-world/ui/lib/device";

import { api } from "../../../lib/api";
import { authClient } from "../../../lib/auth";
import { formatDate } from "../../../lib/format";
import { ghost, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Action, Item, Row } from "./row";

type Passkey = NonNullable<
  Awaited<ReturnType<typeof authClient.passkey.listUserPasskeys>>["data"]
>[number];

export function Security({
  current,
  passkeys,
  sessions,
}: {
  current: string;
  passkeys: Passkey[];
  sessions: sessionItem[];
}) {
  const ordered = sessions.toSorted(
    (a, b) =>
      Number(b.id === current) - Number(a.id === current) ||
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  return (
    <div className="border-ink border-t">
      <Row label={m.account_passkeys()}>
        <div className="col-span-2 grid gap-3.5">
          <p className="text-mute max-w-[52ch] text-[13px]">
            {m.account_passkeys_hint()}
          </p>
          {passkeys.length ? (
            <ul>
              {passkeys.map((passkey) => (
                <Item
                  action={
                    <Action
                      className={textLink}
                      run={async () => {
                        const { error } =
                          await authClient.passkey.deletePasskey({
                            id: passkey.id,
                          });
                        return error;
                      }}
                    >
                      {m.account_passkey_delete()}
                    </Action>
                  }
                  detail={m.account_passkey_added_on({
                    date: formatDate(passkey.createdAt),
                  })}
                  key={passkey.id}
                  name={passkey.name || m.account_passkey()}
                />
              ))}
            </ul>
          ) : null}
          <Action
            className={ghost}
            run={async () => {
              const result = await authClient.passkey.addPasskey({
                name: device(navigator.userAgent, m.account_passkey()),
              });
              return result?.error;
            }}
          >
            {m.account_passkey_add()}
          </Action>
        </div>
      </Row>
      <Row label={m.account_devices()}>
        <div className="col-span-2 grid gap-3.5">
          <ul>
            {ordered.map((session) => (
              <Item
                action={
                  session.id === current ? (
                    <span className="text-label border-line border px-2 py-[3px] uppercase">
                      {m.account_device_current()}
                    </span>
                  ) : (
                    <Action
                      className={textLink}
                      run={async () => {
                        const { error } = await api.account
                          .sessions({ id: session.id })
                          .delete();
                        return error && {};
                      }}
                    >
                      {m.account_device_sign_out()}
                    </Action>
                  )
                }
                detail={
                  session.id === current
                    ? m.account_device_active_now()
                    : m.account_device_last_active({
                        date: formatDate(session.updatedAt),
                      })
                }
                key={session.id}
                name={device(session.userAgent, m.account_device_unknown())}
              />
            ))}
          </ul>
          {sessions.length > 1 ? (
            <Action
              className={ghost}
              run={async () => {
                const { error } = await authClient.revokeOtherSessions();
                return error;
              }}
            >
              {m.account_devices_sign_out_others()}
            </Action>
          ) : null}
        </div>
      </Row>
    </div>
  );
}
