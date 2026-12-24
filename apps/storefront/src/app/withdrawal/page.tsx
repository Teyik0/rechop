import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { api } from "../../lib/api";
import { authClient } from "../../lib/auth";
import { m } from "../../paraglide/messages";
import { Withdrawal } from "./components/withdrawal";

export const route = defineRoute("/withdrawal/")
  .config({
    mode: "ssr",
    query: t.Object({ order: t.Optional(t.String()) }),
  })
  .loader(async ({ headers, log, site }) => {
    const [store, session] = await Promise.all([
      api.stores.host({ host: site }).get(),
      authClient.getSession({
        fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
      }),
    ]);
    if (store.error) {
      if (store.error.status === 404) {
        notFound();
      }
      throw store.error;
    }
    if (session.error) {
      log.warn("The withdrawal form could not be prefilled", {
        session: { status: session.error.status },
      });
    }
    return {
      customer: {
        email: session.data?.user.email ?? "",
        name: session.data?.user.name ?? "",
      },
      storeId: store.data.id,
    };
  })
  .head(() => ({
    meta: [
      { title: m.withdrawal_meta_title() },
      { name: "description", content: m.withdrawal_meta_description() },
    ],
  }))
  .page(({ customer, query: { order }, storeId }) => (
    <div className="px-gutter mx-auto max-w-3xl pt-40" data-header="ink">
      <Withdrawal
        customer={customer}
        key={order}
        order={order}
        storeId={storeId}
      />
      <p className="text-mute mt-10 text-[13px]">
        <ParaglideMessage
          inputs={{}}
          markup={{
            a: ({ children }) => (
              <Link
                className="text-ink underline underline-offset-3"
                to="/legal"
              >
                {children}
              </Link>
            ),
          }}
          message={m.withdrawal_contact}
        />
      </p>
    </div>
  ));
