import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { PaymentAccountCard } from "./components/payment-account-card";

export const route = defineRoute("/(dashboard)/payments/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const payments = (async () => {
      const [account, team] = await Promise.all([
        api["payment-account"].get({
          headers: { cookie },
          query: { refresh: true },
        }),
        api.organization.team.get({ headers: { cookie } }),
      ]);
      if (account.error && account.error.status !== 404) {
        throw account.error;
      }
      if (team.error) {
        throw team.error;
      }
      return {
        account: account.data ?? null,
        canManage: team.data.me.role === "owner",
      };
    })();
    return defer({ payments });
  })
  .head(() => ({ meta: [{ title: "Payments — Rechop" }] }))
  .page(({ payments }) => (
    <Page title="Payments">
      <Await fallback={<ListSkeleton />} resolve={payments}>
        {({ account, canManage }) => (
          <div className="grid max-w-3xl gap-4">
            <PaymentAccountCard account={account} canManage={canManage} />
          </div>
        )}
      </Await>
    </Page>
  ));
