import { device } from "@rechop/ui/lib/device";

import { useShopper } from "../../../components/shopper";
import { formatDate } from "../../../lib/format";
import { accountError } from "../../../lib/sign-in";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Action, Item, Loaded, Row, useAnswer } from "./row";

const VIA = {
  code: m.account_device_via_code,
  google: m.account_device_via_google,
  password: m.account_device_via_password,
} as const;

export function Security() {
  const { rechop } = useShopper();
  const { data, failed, reload } = useAnswer(() => rechop.account.sessions());
  return (
    <Loaded data={data} failed={failed}>
      {(sessions) => (
        <div className="border-ink border-t">
          <Row label={m.account_devices()}>
            <div className="col-span-2 grid gap-3.5">
              <p className="text-mute max-w-[52ch] text-[13px]">
                {m.account_devices_hint()}
              </p>
              <ul>
                {sessions
                  .toSorted(
                    (a, b) =>
                      Number(b.current) - Number(a.current) ||
                      b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
                  )
                  .map((session) => (
                    <Item
                      action={
                        session.current ? (
                          <span className="text-label border-line border px-2 py-[3px] uppercase">
                            {m.account_device_current()}
                          </span>
                        ) : (
                          <Action
                            className={textLink}
                            run={async () => {
                              const { error } =
                                await rechop.account.revokeSession(session.id);
                              await reload();
                              return error ? accountError(error) : undefined;
                            }}
                          >
                            {m.account_device_sign_out()}
                          </Action>
                        )
                      }
                      detail={`${VIA[session.via]()} · ${
                        session.current
                          ? m.account_device_active_now()
                          : m.account_device_last_active({
                              date: formatDate(session.lastSeenAt),
                            })
                      }`}
                      key={session.id}
                      name={device(
                        session.userAgent ?? "",
                        m.account_device_unknown(),
                      )}
                    />
                  ))}
              </ul>
            </div>
          </Row>
        </div>
      )}
    </Loaded>
  );
}
