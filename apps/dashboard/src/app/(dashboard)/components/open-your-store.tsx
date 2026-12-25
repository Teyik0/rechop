import type * as LegalTextModel from "@rechop/server/modules/legal-texts/model";
import { Badge } from "@rechop/ui/components/badge";
import { Link } from "@teyik0/furin/link";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Panel } from "../../../components/panel";
import { ROW_LINK } from "../../../components/row-link";
import { formatList } from "../../../lib/format";
import { languageName } from "../../../lib/locales";
import { ROW } from "../constants";

export interface setupState {
  delivers: boolean;
  hasProduct: boolean;
  identified: boolean;
  missingTexts: LegalTextModel.listResult["missing"];
  paid: boolean;
  priced: boolean;
}

export const setupDone = ({
  hasProduct,
  identified,
  missingTexts,
  paid,
  priced,
  delivers,
}: setupState) =>
  hasProduct &&
  identified &&
  !missingTexts.length &&
  paid &&
  priced &&
  delivers;

function Step({
  children,
  done,
  hint,
  soon = false,
}: {
  children: ReactNode;
  done?: boolean;
  hint: ReactNode;
  soon?: boolean;
}) {
  return (
    <li className={`${ROW} py-3 ${soon ? "opacity-60" : ""}`}>
      <span
        className={`grid size-6 shrink-0 place-items-center rounded-full border ${done ? "bg-primary border-primary text-primary-foreground" : ""}`}
      >
        {done ? <CheckIcon aria-hidden="true" className="size-3.5" /> : null}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <span className={done ? "text-muted-foreground line-through" : ""}>
          {children}
        </span>
        <span className="text-muted-foreground block text-xs">{hint}</span>
      </div>
      {soon ? (
        <Badge variant="secondary">Soon</Badge>
      ) : (
        <ChevronRightIcon
          aria-hidden="true"
          className="text-muted-foreground size-4"
        />
      )}
      <span className="sr-only">{done ? "Done" : "To do"}</span>
    </li>
  );
}

export function OpenYourStore({
  hasProduct,
  identified,
  missingTexts,
  paid,
  priced,
  delivers,
}: setupState) {
  return (
    <Panel title="Open Your Store">
      <ol className="divide-y">
        <Step done={hasProduct} hint="Its name, photos and variants.">
          <Link className={ROW_LINK} to="/products/new">
            Add a product
          </Link>
        </Step>
        <Step done={priced} hint="Set what it costs in your store.">
          <Link className={ROW_LINK} to="/products">
            Price it in your store
          </Link>
        </Step>
        <Step
          done={delivers}
          hint="One flat rate and one delivery time per country, or order pickup at one of your locations."
        >
          <Link className={ROW_LINK} to="/settings/shipping">
            Ship or offer pickup
          </Link>
        </Step>
        <Step
          done={identified}
          hint="Your stores refuse checkout until they can show who sells, and while your business charges VAT."
        >
          <Link className={ROW_LINK} to="/settings/legal">
            Say who sells
          </Link>
        </Step>
        <Step
          done={!missingTexts.length}
          hint={
            missingTexts.length
              ? `Your stores refuse checkout in a language without them. Missing: ${formatList(missingTexts.map(({ kind, locale }) => `${kind === "TERMS" ? "terms" : "privacy"} in ${languageName(locale)}`))}.`
              : "The same texts serve every store."
          }
        >
          <Link className={ROW_LINK} to="/settings/legal">
            Publish your terms and privacy policy
          </Link>
        </Step>
        <Step
          done={paid}
          hint="Your stores refuse checkout until your Stripe account is active."
        >
          <Link className={ROW_LINK} to="/settings">
            Turn on payments
          </Link>
        </Step>
        <Step
          hint={
            <>
              Sell on your own site, like{" "}
              <a
                className="relative z-10 underline underline-offset-4"
                href="https://spice-world.rechop.app"
                rel="noopener"
                target="_blank"
              >
                Spice World
              </a>
              .
            </>
          }
          soon
        >
          Connect your site
        </Step>
      </ol>
    </Panel>
  );
}
