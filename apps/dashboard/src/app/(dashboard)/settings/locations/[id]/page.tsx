import { uuid } from "@rechop/server/modules/shared";
import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { api } from "../../../../../lib/api";
import { readMapsKey } from "../../../../../lib/maps";
import { LocationEditor } from "../components/location-editor";

export const route = defineRoute("/(dashboard)/settings/locations/$id/")
  .config({ mode: "ssr", params: t.Object({ id: uuid }) })
  .loader(async ({ headers: { cookie }, params: { id } }) => {
    const { data: locations, error } = await api.locations.get.live({
      headers: { cookie },
    });
    if (error) {
      throw error;
    }
    const location = locations.find((other) => other.id === id);
    if (!location) {
      notFound();
    }
    return { location, locations, mapsKey: readMapsKey() };
  })
  .head(({ location }) => ({
    meta: [{ title: `${location.name} — Rechop` }],
  }))
  .page(({ location, mapsKey }) => (
    <LocationEditor initial={location} key={location.id} mapsKey={mapsKey} />
  ));
