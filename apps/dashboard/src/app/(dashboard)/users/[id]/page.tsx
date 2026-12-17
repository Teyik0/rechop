import { originOf } from "@rechop/server/lib/hosts/origins";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { Await, defer, defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { Stats } from "../../../../components/stats";
import { api, authClient } from "../../../../lib/api";
import { formatAgo, formatAmounts, formatCount } from "../../../../lib/format";
import { countOf } from "../../orders/components/order-status";
import {
  PAID_STATUSES,
  STATUSES,
  UNPAID_STATUSES,
} from "../../orders/constants";
import {
  UserDanger,
  UserDetails,
  UserHeader,
  UserRole,
  UserSessions,
} from "../components/user-detail";
import { UserOrders } from "../components/user-orders";

export const route = defineRoute("/(dashboard)/users/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params, request }) => {
    const facetsRequest = (async () => {
      try {
        return {
          result: await api.orders.facets.get.live({
            query: { userId: params.id },
            headers: { cookie },
          }),
        };
      } catch (error) {
        return { error };
      }
    })();
    const [profile, sessions] = await Promise.all([
      api.users(params).get({ headers: { cookie } }),
      authClient.admin.listUserSessions({
        userId: params.id,
        fetchOptions: {
          headers: {
            cookie: cookie ?? "",
            origin: originOf(new URL(request.url).host),
          },
        },
      }),
    ]);
    if (profile.error) {
      if (profile.error.status === 404) {
        notFound();
      }
      throw profile.error;
    }
    if (sessions.error) {
      throw new Error(sessions.error.message);
    }
    const orderFacets = (async () => {
      const settled = await facetsRequest;
      if ("error" in settled) {
        throw settled.error;
      }
      const { data, error } = settled.result;
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({
      orderFacets,
      profile: profile.data,
      sessions: sessions.data.sessions,
    });
  })
  .head(({ profile }) => ({
    meta: [{ title: `${profile.name || profile.email} — Rechop` }],
  }))
  .page(({ orderFacets, profile, sessions, user }) => {
    const self = profile.id === user.id;
    return (
      <Page
        parents={[{ label: "Users", to: "/users" }]}
        title={profile.name || profile.email || profile.id}
      >
        <UserHeader profile={profile} self={self} sessions={sessions.length} />
        <Stats
          items={[
            { label: "Paid Orders", value: formatCount(profile.ordersCount) },
            { label: "Total Spent", value: formatAmounts(profile.totalSpent) },
            {
              label: "Average Order",
              value: formatAmounts(
                profile.totalSpent.map(({ amount, currency, orders }) => ({
                  amount: Math.round(amount / orders),
                  currency,
                })),
              ),
            },
            {
              label: "Last Order",
              value: profile.lastOrderAt ? formatAgo(profile.lastOrderAt) : "—",
            },
          ]}
        />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_22rem]">
          <Await
            fallback={<Skeleton className="h-96 rounded-xl" />}
            resolve={orderFacets}
          >
            {(facets) => (
              <UserOrders
                total={countOf(facets, PAID_STATUSES)}
                unpaid={countOf(facets, UNPAID_STATUSES)}
                userId={profile.id}
              />
            )}
          </Await>
          <div className="flex flex-col gap-6">
            <UserDetails profile={profile} />
            <UserRole profile={profile} self={self} />
            <UserSessions sessions={sessions} userId={profile.id} />
            <Await
              fallback={<Skeleton className="h-32 rounded-xl" />}
              resolve={orderFacets}
            >
              {(facets) => (
                <UserDanger
                  ordersTotal={countOf(facets, STATUSES)}
                  profile={profile}
                  self={self}
                />
              )}
            </Await>
          </div>
        </div>
      </Page>
    );
  });
