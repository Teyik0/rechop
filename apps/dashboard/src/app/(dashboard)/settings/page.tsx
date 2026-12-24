import { Skeleton } from "@rechop/ui/components/skeleton";
import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { SettingsCard } from "../../../components/settings-card";
import { api } from "../../../lib/api";
import { LanguagesCard } from "./components/languages-card";
import { OrganizationNameCard } from "./components/organization-name-card";
import { PaymentAccountCard } from "./components/payment-account-card";

export const route = defineRoute("/(dashboard)/settings/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const canManage = (async () => {
      const { data, error } = await api.organization.team.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data.me.role === "owner";
    })();
    const payments = (async () => {
      const [account, isOwner] = await Promise.all([
        api["payment-account"].get({
          headers: { cookie },
          query: { refresh: true },
        }),
        canManage,
      ]);
      if (account.error && account.error.status !== 404) {
        throw account.error;
      }
      return { account: account.data ?? null, canManage: isOwner };
    })();
    return defer({ canManage, payments });
  })
  .head(() => ({ meta: [{ title: "Organization — Rechop" }] }))
  .page(({ canManage, organization, payments }) => (
    <Page title="Organization">
      <div className="grid max-w-3xl gap-4">
        <Await
          errorElement={
            <SettingsCard
              description="We couldn’t load it. Reload the page to try again."
              title="Organization Name"
            />
          }
          fallback={<Skeleton className="h-48 rounded-xl" />}
          resolve={canManage}
        >
          {(isOwner) => (
            <OrganizationNameCard
              canManage={isOwner}
              key={organization.id}
              name={organization.name}
            />
          )}
        </Await>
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
          {({ account, canManage: isOwner }) => (
            <PaymentAccountCard account={account} canManage={isOwner} />
          )}
        </Await>
        <LanguagesCard />
      </div>
    </Page>
  ));
