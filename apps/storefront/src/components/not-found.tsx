import { Link } from "@teyik0/furin/link";

import { ghost, solid } from "../lib/styles";
import { m } from "../paraglide/messages";
import { FailurePanel } from "./failure-panel";

export function NotFound() {
  return (
    <FailurePanel
      actions={
        <>
          <Link className={solid} to="/collection">
            {m.common_missing_shop()}
          </Link>
          <Link className={ghost} to="/">
            {m.common_back_home()}
          </Link>
        </>
      }
      detail={m.common_missing_detail()}
      eyebrow={m.common_missing_eyebrow()}
      title={m.common_missing_title()}
    />
  );
}
