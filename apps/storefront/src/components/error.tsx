import type { ErrorProps } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { ghost, solid } from "../lib/styles";
import { m } from "../paraglide/messages";
import { FailurePanel } from "./failure-panel";

export function ErrorScreen({ error, reset }: ErrorProps) {
  return (
    <FailurePanel
      actions={
        <>
          <button className={solid} onClick={reset} type="button">
            {m.common_retry()}
          </button>
          <Link className={ghost} to="/">
            {m.common_back_home()}
          </Link>
        </>
      }
      detail={
        error.status >= 500
          ? m.common_failed_unavailable({ digest: error.digest })
          : m.common_failed_detail({ digest: error.digest })
      }
      eyebrow={m.common_failed_eyebrow({ status: error.status })}
      title={m.common_failed_title()}
    />
  );
}
