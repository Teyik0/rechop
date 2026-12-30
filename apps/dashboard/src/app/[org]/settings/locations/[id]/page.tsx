import { uuid } from "@rechop/server/modules/shared";
import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { api } from "../../../../../lib/api";
import { organizationSlug } from "../../../../../lib/organization";
import { LocationEditor } from "../components/location-editor";

export const route = defineRoute("/$org/settings/locations/$id/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug, id: uuid }),
  })
  .loader(async ({ headers: { cookie }, params: { id } }) => {
    const [{ data: locations, error }, stores] = await Promise.all([
      api.locations.get.live({ headers: { cookie } }),
      api.stores.get.live({ headers: { cookie } }),
    ]);
    if (error) {
      throw error;
    }
    if (stores.error) {
      throw stores.error;
    }
    const location = locations.find((other) => other.id === id);
    if (!location) {
      notFound();
    }
    return { location, locations, stores: stores.data };
  })
  .head(({ location }) => ({
    meta: [{ title: `${location.name} — Rechop` }],
  }))
  .page(({ location }) => (
    <LocationEditor initial={location} key={location.id} />
  ));
