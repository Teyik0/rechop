import * as OrderModel from "@rechop/server/modules/orders/model";
import { uuid } from "@rechop/server/modules/shared";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../components/page";
import { TableSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { ParcelsList } from "./components/parcels-list";
import {
  ALL_LOCATIONS,
  listOf,
  LOCATION_COOKIE,
  pageQuery,
  STEPS,
} from "./constants";

export const route = defineRoute("/(dashboard)/parcels/")
  .config({
    mode: "ssr",
    query: t.Object(
      {
        locationId: t.Optional(t.Union([uuid, t.Literal(ALL_LOCATIONS)])),
        shipping: t.Optional(t.UnionEnum(STEPS)),
        q: OrderModel.getQuery.properties.q,
      },
      { additionalProperties: false },
    ),
  })
  .loader(async ({ cookie: cookies, headers: { cookie }, query, redirect }) => {
    const [{ data: locations, error }, stores] = await Promise.all([
      api.locations.get.live({ headers: { cookie } }),
      api.stores.get({ headers: { cookie } }),
    ]);
    if (error) {
      throw error;
    }
    if (stores.error) {
      throw stores.error;
    }
    const { q, shipping = "PENDING" } = query;
    const wanted =
      query.locationId ?? String(cookies[LOCATION_COOKIE]?.value ?? "");
    const locationId =
      locations.length > 1
        ? locations.find(({ id }) => id === wanted)?.id
        : undefined;
    const shown = locationId ?? ALL_LOCATIONS;
    if (query.locationId !== shown) {
      const search = new URLSearchParams({
        locationId: shown,
        shipping,
        ...(q && { q }),
      });
      throw redirect(`/parcels?${search}`);
    }
    const listed = listOf({ locationId, q, shipping });
    const list = (async () => {
      const [orders, facets] = await Promise.all([
        api.orders.get.live({
          query: pageQuery(listed),
          headers: { cookie },
        }),
        api.orders.facets.get.live({
          query: { locationId, q },
          headers: { cookie },
        }),
      ]);
      if (orders.error) {
        throw orders.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      return { facets: facets.data, listed, orders: orders.data };
    })();
    return { ...defer({ list }), locations, stores: stores.data };
  })
  .head(() => ({ meta: [{ title: "Parcels — Rechop" }] }))
  .page(({ list, query, stores }) => (
    <Page title="Parcels">
      <Await fallback={<TableSkeleton />} resolve={list}>
        {({ listed }, stale) => (
          <ParcelsList
            listed={listed}
            query={query}
            stale={stale}
            stores={stores}
          />
        )}
      </Await>
    </Page>
  ));
