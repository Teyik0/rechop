import type { Customer } from "@rechop/sdk";
import { useState } from "react";

import { CodeForm } from "../../../components/code-form";
import { useShopper } from "../../../components/shopper";
import { accountError } from "../../../lib/sign-in";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";
import { Action, Row, Value } from "./row";

const download = (content: unknown) => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(content, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "account-data.json";
  link.click();
  URL.revokeObjectURL(url);
};

export function Data({
  customer,
  onDeleted,
}: {
  customer: Customer;
  onDeleted: () => void;
}) {
  const { rechop } = useShopper();
  return (
    <div className="border-ink border-t">
      <Row label={m.account_export()}>
        <Value note={m.account_export_hint()}>{m.account_export_file()}</Value>
        <Action
          className={textLink}
          run={async () => {
            const { data, error } = await rechop.account.export();
            if (error) {
              return accountError(error);
            }
            download(data);
          }}
        >
          {m.account_export_download()}
        </Action>
      </Row>
      <DeleteRow email={customer.email} onDeleted={onDeleted} />
    </div>
  );
}

function DeleteRow({
  email,
  onDeleted,
}: {
  email: string;
  onDeleted: () => void;
}) {
  const { rechop } = useShopper();
  const [asked, setAsked] = useState(false);
  const send = async () => {
    const { error } = await rechop.account.sendCode(
      email,
      "deletion",
      getLocale(),
    );
    return error ? accountError(error) : undefined;
  };
  if (asked) {
    return (
      <Row label={m.account_delete()}>
        <div className="col-span-2 grid max-w-[420px] gap-4">
          <p className="text-[13px]">{m.account_delete_keeps()}</p>
          <CodeForm
            email={email}
            onBack={() => setAsked(false)}
            other={m.account_delete_back()}
            resend={send}
            submit={m.account_delete_confirm()}
            verify={async ({ code }) => {
              const { error } = await rechop.account.delete(code);
              if (error) {
                return accountError(error);
              }
              onDeleted();
            }}
          />
        </div>
      </Row>
    );
  }
  return (
    <Row label={m.account_delete()}>
      <Value note={m.account_delete_hint()}>{m.account_delete_scope()}</Value>
      <Action
        className={textLink}
        run={async () => {
          const refused = await send();
          if (!refused) {
            setAsked(true);
          }
          return refused;
        }}
      >
        {m.account_delete_ask()}
      </Action>
    </Row>
  );
}
