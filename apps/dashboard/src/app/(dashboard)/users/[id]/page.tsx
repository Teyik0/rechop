import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { Stats } from "../../../../components/stats";
import { api, authClient } from "../../../../lib/api";
import { formatAgo, formatCount, formatPrice } from "../../../../lib/format";
import { countAll } from "../../orders/components/order-status";
import {
  UserDanger,
  UserDetails,
  UserHeader,
  UserRole,
  UserSessions,
} from "../components/user-detail";
import { ORDERS_PAGE_SIZE, UserOrders } from "../components/user-orders";

export const route = defineRoute("/(dashboard)/users/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params, request }) => {
    const [profile, sessions, orders, orderFacets] = await Promise.all([
      api.users(params).get({ headers: { cookie } }),
      authClient.admin.listUserSessions({
        userId: params.id,
        fetchOptions: {
          headers: {
            cookie: cookie ?? "",
            origin: new URL(request.url).origin,
          },
        },
      }),
      api.orders.get.live({
        query: { userId: params.id, take: ORDERS_PAGE_SIZE },
        headers: { cookie },
      }),
      api.orders.facets.get.live({
        query: { userId: params.id },
        headers: { cookie },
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
    if (orders.error) {
      throw orders.error;
    }
    if (orderFacets.error) {
      throw orderFacets.error;
    }
    return {
      orderFacets: orderFacets.data,
      profile: profile.data,
      sessions: sessions.data.sessions,
    };
  })
  .head(({ profile }) => ({
    meta: [{ title: `${profile.name || profile.email} — Spice World` }],
  }))
  .page(({ orderFacets, profile, sessions, user }) => {
    const self = profile.id === user.id;
    const ordersTotal = countAll(orderFacets);
    return (
      <Page
        parents={[{ label: "Users", to: "/users" }]}
        title={profile.name || profile.email || profile.id}
      >
        <UserHeader profile={profile} self={self} sessions={sessions.length} />
        <Stats
          items={[
            { label: "Paid Orders", value: formatCount(profile.ordersCount) },
            { label: "Total Spent", value: formatPrice(profile.totalSpent) },
            {
              label: "Average Order",
              value: profile.ordersCount
                ? formatPrice(
                    Math.round(profile.totalSpent / profile.ordersCount),
                  )
                : "—",
            },
            {
              label: "Last Order",
              value: profile.lastOrderAt ? formatAgo(profile.lastOrderAt) : "—",
            },
          ]}
        />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <UserOrders total={ordersTotal} userId={profile.id} />
          <div className="flex flex-col gap-6">
            <UserDetails profile={profile} />
            <UserRole profile={profile} self={self} />
            <UserSessions sessions={sessions} userId={profile.id} />
            <UserDanger
              ordersTotal={ordersTotal}
              profile={profile}
              self={self}
            />
          </div>
        </div>
      </Page>
    );
  });
