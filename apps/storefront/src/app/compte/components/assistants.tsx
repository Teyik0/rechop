import type { appItem } from "@spice-world/server/modules/users/model";
import { useEffect, useRef, useState } from "react";

import { api } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { textLink } from "../../../lib/styles";
import { Action, Item, Row } from "./row";

export function Assistants({ apps }: { apps: appItem[] }) {
  return (
    <section className="scroll-mt-16" id="assistants">
      <h2 className="text-title mb-7">Assistants</h2>
      <div className="border-ink border-t">
        <Row label="Accès autorisés">
          <div className="col-span-2 grid gap-3.5">
            <p className="text-mute max-w-[52ch] text-[13px]">
              Les assistants IA que vous avez autorisés à consulter le catalogue
              et à préparer votre panier. Ils ne peuvent jamais payer à votre
              place.
            </p>
            {apps.length ? (
              <ul>
                {apps.map((app) => (
                  <Item
                    action={<Revoke clientId={app.clientId} />}
                    detail={`Autorisé le ${formatDate(app.createdAt)} · ${app.scopes.some((scope) => scope.endsWith(":write")) ? "Lecture et modifications" : "Lecture seule"}`}
                    key={app.clientId}
                    name={app.name ?? "Assistant"}
                  />
                ))}
              </ul>
            ) : (
              <p>Aucun assistant n’a accès à votre compte.</p>
            )}
          </div>
        </Row>
      </div>
    </section>
  );
}

function Revoke({ clientId }: { clientId: string }) {
  const [confirming, setConfirming] = useState<boolean>();
  const [revoking, setRevoking] = useState(false);
  const controls = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) {
      controls.current?.querySelector("button")?.focus();
    }
    if (confirming === false) {
      trigger.current?.focus();
    }
  }, [confirming]);
  return confirming ? (
    <span
      className="flex items-start gap-4"
      onSubmitCapture={() => setRevoking(true)}
      ref={controls}
    >
      <Action
        className={textLink}
        run={async () => {
          try {
            const { error } = await api.account.apps({ clientId }).delete();
            return (
              error && {
                message: error.value.detail ?? error.value.title,
              }
            );
          } finally {
            setRevoking(false);
          }
        }}
      >
        Confirmer le retrait
      </Action>
      <button
        className={textLink}
        disabled={revoking}
        onClick={() => setConfirming(false)}
        type="button"
      >
        Annuler
      </button>
    </span>
  ) : (
    <button
      className={textLink}
      onClick={() => setConfirming(true)}
      ref={trigger}
      type="button"
    >
      Retirer l’accès
    </button>
  );
}
