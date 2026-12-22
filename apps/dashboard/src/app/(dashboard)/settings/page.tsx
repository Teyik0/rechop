import { Skeleton } from "@rechop/ui/components/skeleton";
import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { SettingsCard } from "../../../components/settings-card";
import { api } from "../../../lib/api";
import { LanguagesCard } from "./components/languages-card";
import { PaymentAccountCard } from "./components/payment-account-card";

export const route = defineRoute("/(dashboard)/settings/")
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
  .head(() => ({ meta: [{ title: "Organization — Rechop" }] }))
  .page(({ payments }) => (
    <Page title="Organization">
      <div className="grid max-w-3xl gap-4">
        <Await
          errorElement={
            <SettingsCard
              description="We couldn’t load it. Reload the page to try again."
              title="Stripe Account"
            />
          }
          fallback={<Skeleton className="h-44 rounded-xl" />}
          resolve={payments}
        >
          {({ account, canManage }) => (
            <PaymentAccountCard account={account} canManage={canManage} />
          )}
        </Await>
        <LanguagesCard />
      </div>
    </Page>
  ));
