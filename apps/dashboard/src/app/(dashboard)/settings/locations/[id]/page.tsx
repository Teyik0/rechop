import { uuid } from "@rechop/server/modules/shared";
import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { LocationEditor } from "../components/location-editor";

export const route = defineRoute("/(dashboard)/settings/locations/$id/")
  .config({ mode: "ssr", params: t.Object({ id: uuid }) })
  .loader(async ({ headers: { cookie }, params: { id } }) => {
    const { data, error } = await api
      .locations({ locationId: id })
      .get({ headers: { cookie } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return { location: data };
  })
  .head(({ location }) => ({
    meta: [{ title: `${location.name} — Rechop` }],
  }))
  .page(({ location }) => (
    <Page
      parents={[
        { label: "Settings", to: "/settings" },
        { label: "Locations", to: "/settings/locations" },
      ]}
      title={location.name}
    >
      <LocationEditor initial={location} key={location.id} />
    </Page>
  ));
