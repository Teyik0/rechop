import { Link } from "@teyik0/furin/link";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { accountError, useBackFromGoogle } from "../lib/sign-in";
import { m } from "../paraglide/messages";
import { useShopper } from "./shopper";

const link = "underline underline-offset-3";

export function GoogleReturn() {
  const { customer, googleError, googleInline } = useShopper();
  const back = useBackFromGoogle();
  const [closed, setClosed] = useState<unknown>();
  const [landed, setLanded] = useState<{ as: string | null }>();
  if (back && !landed && customer !== undefined) {
    setLanded({ as: customer?.id ?? null });
  }
  const shown = googleError ?? landed;
  if (closed !== undefined && closed === shown) {
    return null;
  }
  const close = () => setClosed(shown);
  if (googleError) {
    return googleInline ? null : (
      <Notice alert onClose={close}>
        {accountError(googleError)}{" "}
        <Link className={link} to="/sign-in">
          {m.auth_panel_sign_in()}
        </Link>
      </Notice>
    );
  }
  if (!back) {
    return null;
  }
  if (!landed) {
    return <Notice>{m.auth_google_pending()}</Notice>;
  }
  if ((customer?.id ?? null) !== landed.as) {
    return null;
  }
  return customer ? (
    <Notice onClose={close}>
      {m.auth_google_done({ email: customer.email })}{" "}
      <Link className={link} to="/account">
        {m.auth_google_account()}
      </Link>
    </Notice>
  ) : (
    <Notice alert onClose={close}>
      {accountError({ code: "GOOGLE_SIGN_IN_CANCELLED" })}{" "}
      <Link className={link} to="/sign-in">
        {m.auth_panel_sign_in()}
      </Link>
    </Notice>
  );
}

function Notice({
  alert = false,
  children,
  onClose,
}: {
  alert?: boolean;
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className="px-gutter pointer-events-none fixed inset-x-0 bottom-4 z-2 flex justify-center">
      <p
        aria-busy={!(alert || onClose)}
        className="bg-night text-soft pointer-events-auto flex max-w-[560px] items-start gap-3 px-4 py-3 text-[13px] shadow-lg"
        role={alert ? "alert" : "status"}
      >
        <span
          aria-hidden="true"
          className={`mt-[7px] size-[7px] shrink-0 rounded-full ${alert ? "bg-flare" : "bg-leaf"} ${onClose ? "" : "animate-pulse"}`}
        />
        <span>{children}</span>
        {onClose ? (
          <button
            aria-label={m.common_close()}
            className="-m-1 shrink-0 p-1 opacity-70 hover:opacity-100"
            onClick={onClose}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </p>
    </div>
  );
}
