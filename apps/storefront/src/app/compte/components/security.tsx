import type { sessionItem } from "@spice-world/server/modules/users/model";
import { device } from "@spice-world/ui/lib/device";

import { api, authClient } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { ghost, textLink } from "../../../lib/styles";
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
    <section className="scroll-mt-16" id="securite">
      <h2 className="text-title mb-7">Sécurité</h2>
      <div className="border-ink border-t">
        <Row label="Clés d’accès">
          <div className="col-span-2 grid gap-3.5">
            <p className="text-mute max-w-[52ch] text-[13px]">
              Connectez-vous avec Face&nbsp;ID, Touch&nbsp;ID ou
              Windows&nbsp;Hello, sans mot de passe.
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
                          return error?.message;
                        }}
                      >
                        Supprimer
                      </Action>
                    }
                    detail={`Ajoutée le ${formatDate(passkey.createdAt)}`}
                    key={passkey.id}
                    name={passkey.name || "Clé d’accès"}
                  />
                ))}
              </ul>
            ) : null}
            <Action
              className={ghost}
              run={async () => {
                const result = await authClient.passkey.addPasskey({
                  name: device(navigator.userAgent, "Clé d’accès"),
                });
                return result?.error?.message;
              }}
            >
              Ajouter une clé d’accès
            </Action>
          </div>
        </Row>
        <Row label="Appareils connectés">
          <div className="col-span-2 grid gap-3.5">
            <ul>
              {ordered.map((session) => (
                <Item
                  action={
                    session.id === current ? (
                      <span className="text-label border-line border px-2 py-[3px] uppercase">
                        Cet appareil
                      </span>
                    ) : (
                      <Action
                        className={textLink}
                        run={async () => {
                          const { error } = await api.account
                            .sessions({ id: session.id })
                            .delete();
                          return error ? "Déconnexion impossible." : undefined;
                        }}
                      >
                        Déconnecter
                      </Action>
                    )
                  }
                  detail={
                    session.id === current
                      ? "Actif maintenant"
                      : `Dernière activité le ${formatDate(session.updatedAt)}`
                  }
                  key={session.id}
                  name={device(session.userAgent, "Appareil inconnu")}
                />
              ))}
            </ul>
            {sessions.length > 1 ? (
              <Action
                className={ghost}
                run={async () => {
                  const { error } = await authClient.revokeOtherSessions();
                  return error?.message;
                }}
              >
                Déconnecter les autres appareils
              </Action>
            ) : null}
          </div>
        </Row>
      </div>
    </section>
  );
}
