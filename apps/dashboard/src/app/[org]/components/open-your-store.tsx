import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { LAUNCH_PLAN } from "@rechop/server/modules/stores/constants";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { Link } from "../../../components/link";
import { Panel } from "../../../components/panel";
import { ROW_LINK } from "../../../components/row-link";
import { formatList, languageName } from "../../../lib/format";
import { m } from "../../../paraglide/messages";
import { ROW } from "../constants";
import { AiInstructions } from "./ai-instructions";

export interface storeLaunch extends StoreModel.launch {
  handle: string;
  id: string;
  name: string;
}

export interface setupState {
  several: boolean;
  unready: storeLaunch[];
}

type Step = StoreModel.launchStep["what"];

function StepLink({ store, what }: { store: storeLaunch; what: Step }) {
  switch (what) {
    case "PRODUCT":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.PRODUCT.screen}>
          {m.home_step_product()}
        </Link>
      );
    case "PRICE":
      return (
        <Link
          className={ROW_LINK}
          search={{ storeId: store.id }}
          to={LAUNCH_PLAN.PRICE.screen}
        >
          {m.home_step_price()}
        </Link>
      );
    case "DELIVERY":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.DELIVERY.screen}>
          {m.home_step_delivery()}
        </Link>
      );
    case "SELLER":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.SELLER.screen}>
          {m.home_step_seller()}
        </Link>
      );
    case "TEXTS":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.TEXTS.screen}>
          {m.home_step_texts()}
        </Link>
      );
    case "PAYMENTS":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.PAYMENTS.screen}>
          {m.home_step_payments()}
        </Link>
      );
    case "SITE":
      return (
        <Link className={ROW_LINK} to={LAUNCH_PLAN.SITE.screen}>
          {m.home_step_site()}
        </Link>
      );
    default:
      return null;
  }
}

const hintOf = (what: Step, { missingTexts }: storeLaunch): ReactNode => {
  switch (what) {
    case "PRODUCT":
      return m.home_step_product_hint();
    case "PRICE":
      return m.home_step_price_hint();
    case "DELIVERY":
      return (
        <ParaglideMessage
          markup={{
            link: ({ children }) => (
              <Link
                className="relative z-10 underline"
                to="/settings/locations"
              >
                {children}
              </Link>
            ),
          }}
          message={m.home_step_delivery_hint}
        />
      );
    case "SELLER":
      return m.home_step_seller_hint();
    case "TEXTS":
      return missingTexts.length
        ? m.home_step_texts_missing({
            texts: formatList(
              missingTexts.map(({ kind, locale }) =>
                (kind === "TERMS"
                  ? m.home_missing_terms
                  : m.home_missing_privacy)({ language: languageName(locale) }),
              ),
            ),
          })
        : m.home_step_texts_hint();
    case "PAYMENTS":
      return m.home_step_payments_hint();
    case "SITE":
      return m.home_step_site_hint();
    default:
      return null;
  }
};

function Step({
  children,
  done,
  hint,
  who,
}: {
  children: ReactNode;
  done: boolean;
  hint: ReactNode;
  who: StoreModel.launchStep["who"];
}) {
  return (
    <li className={`${ROW} py-3`}>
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
      {done || who === "agent" ? null : (
        <Badge variant="secondary">{m.home_owner_only()}</Badge>
      )}
      <ChevronRightIcon
        aria-hidden="true"
        className="text-muted-foreground size-4"
      />
      <span className="sr-only">{done ? m.home_done() : m.home_todo()}</span>
    </li>
  );
}

function StorePicker({
  onPick,
  store,
  stores,
}: {
  onPick: (id: string) => void;
  store: storeLaunch;
  stores: storeLaunch[];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button className="ml-auto" size="sm" variant="ghost" />}
      >
        {m.home_open_several({ count: stores.length })}
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU_CONTENT}>
        <DropdownMenuRadioGroup onValueChange={onPick} value={store.id}>
          {stores.map(({ id, name }) => (
            <DropdownMenuRadioItem className={MENU_ITEM} key={id} value={id}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function OpenYourStore({
  mcpUrl,
  several,
  unready,
}: setupState & { mcpUrl: string }) {
  const [picked, pick] = useState(unready[0]?.id);
  const store = unready.find(({ id }) => id === picked) ?? unready[0];
  if (!store) {
    return null;
  }
  const linked = store.steps.some(({ done, what }) => what === "SITE" && done);
  return (
    <Panel
      action={
        unready.length > 1 ? (
          <StorePicker onPick={pick} store={store} stores={unready} />
        ) : null
      }
      title={
        several ? m.home_open_named({ name: store.name }) : m.home_open_store()
      }
    >
      {linked ? null : (
        <AiInstructions key={store.id} mcpUrl={mcpUrl} store={store} />
      )}
      <ol className="divide-y">
        {store.steps.map(({ done, what, who }) => (
          <Step done={done} hint={hintOf(what, store)} key={what} who={who}>
            <StepLink store={store} what={what} />
          </Step>
        ))}
      </ol>
    </Panel>
  );
}
