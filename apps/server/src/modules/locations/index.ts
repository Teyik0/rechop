import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { versionHeaders } from "../shared";
import * as LocationModel from "./model";
import { locationService } from "./service";

const withoutAlertEmail = ({
  alertEmail: _,
  ...location
}: LocationModel.locationResult) => location;

export const locationRouter = new Elysia({
  normalize: false,
  name: "locations",
  prefix: "/locations",
  tags: ["Stock locations"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: "hours",
      response: { 200: LocationModel.locationList },
      mcp: {
        name: "list_locations",
        description:
          "List the organization's stock locations, oldest first: a warehouse or a shop that holds stock, with its address, weekly opening hours (hours, null when it publishes none) and the current and coming exceptions to them, such as holidays, its order pickup (pickup, null when customers cannot collect there), where its staff is emailed each new order (alertEmail, null for no email), missedPickups, the paid orders still to collect there at a time it is closed or stopped pickup since (tell the user), and its version, to send as x-version to update_location. Each inventory holds a quantity at each location (list_inventory_levels), stores lists the stores that sell what the location holds, and holdsStock is false while it holds nothing. The first location is where a quantity goes when no locationId is sent.",
      },
    },
    async ({ organizationId, viaSite }) => {
      const locations = await locationService.list({ organizationId });
      return viaSite ? locations.map(withoutAlertEmail) : locations;
    },
  )
  .post(
    "/",
    {
      member: true,
      body: LocationModel.postBody,
      response: { 201: LocationModel.locationResult },
      mcp: {
        name: "create_location",
        description:
          'Create a stock location. It holds nothing and no store sells from it until stock is moved there (transfer_stock, update_inventory) and a store sells from it (stores in update_location). Example: { name: "Entrepôt Lyon" }.',
      },
    },
    async ({ body, invalidate, organizationId }) => {
      const outcome = await locationService.post({ ...body, organizationId });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/inventories/:id/levels");
      }
      return outcome;
    },
  )
  .get(
    "/:locationId",
    {
      member: "hours",
      params: LocationModel.locationParams,
      response: { 200: LocationModel.locationResult },
    },
    async ({ params, organizationId, viaSite }) => {
      const outcome = await locationService.get({ ...params, organizationId });
      return viaSite && !(outcome instanceof Error)
        ? withoutAlertEmail(outcome)
        : outcome;
    },
  )
  .patch(
    "/:locationId",
    {
      member: "hours",
      params: LocationModel.locationParams,
      body: LocationModel.patchBody,
      headers: versionHeaders,
      response: { 200: LocationModel.locationResult },
      mcp: {
        name: "update_location",
        description:
          'Change a stock location: its name, its address, its weekly opening hours, its exceptions and the stores that sell what it holds. The stores that sell from it show its name, address, hours and exceptions to customers once hours is set; hours null hides it again and deletes its exceptions. hours is the whole week, replaced at once: read it with list_locations and send back every day, [] for a closed one. exceptions: { create: [{ startsOn, endsOn, label, ranges }], update: [{ id, … }], delete: [id] } sets periods that replace the week, both days included: ranges [] closes, other ranges open at those times. Two exceptions cannot share a day, so cut a period in two to open in the middle of holidays. Orders to ship stay open during an exception; orders to collect follow the hours and the exceptions. pickup: { readyMinutes, instructions } lets the customers of these stores collect their orders there for free (click and collect), once the location has an address and hours: they choose a time among those of the first day the order can be ready. readyMinutes is the time it takes to prepare (raise it when the place is busy): under a day, it counts from the order, or from the next opening when the place is closed, and an order that cannot be ready before closing goes on at the next opening. Each later opening of the day also starts with that time, two hours at most; from a day (1440) up, it counts from the order. null stops it for new orders. No order already placed is moved: when the answer has missedPickups, the paid orders customers come to collect at a time the location no longer allows, tell the user their numbers and times at once, so they reopen at these times, contact the customers or refund. alertEmail is where the staff of the place learns of each new order to prepare there, one email per parcel once it is paid or moved there; null sends none. Setting one where there was none starts from now: it is told only the parcels paid or moved there since; replacing an address keeps the earlier start. stores: { add: [storeId], remove: [storeId] } has stores (ids from list_stores) start or stop selling what it holds, at once: a store it is added to takes from it last, so change the order with update_store, and a store that sells from it alone cannot be removed. Warn the user when a store would then sell only from locations whose holdsStock is false: the products that count their stock would show as sold out. Orders already placed keep the location they leave from. Pass x-version: the version from list_locations; a stale version is rejected with the current one. Example, closed for two weeks in August: { exceptions: { create: [{ startsOn: "2027-08-02", endsOn: "2027-08-15", label: "Congés d’été", ranges: [] }] } }. Order pickup at a location of a store, open in the next 7 days, does the DELIVERY step of get_launch_status.',
      },
    },
    async ({ params, body, headers, invalidate, organizationId, viaSite }) => {
      if (body.stores) {
        invalidate("/stores");
        invalidate("/stores/:storeId");
        invalidate("/products");
        invalidate("/products/facets");
        invalidate("/stores/:storeId/products");
      }
      const outcome = await locationService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/inventories/:id/levels");
        invalidate("/orders");
        invalidate("/orders/:id");
      }
      return viaSite && !(outcome instanceof Error)
        ? withoutAlertEmail(outcome)
        : outcome;
    },
  )
  .delete(
    "/:locationId",
    {
      member: true,
      params: LocationModel.locationParams,
      mcp: {
        name: "delete_location",
        description:
          "Delete a stock location that holds no stock and that no order reserved stock at, even one cancelled since. Transfer its stock first (transfer_stock). The organization keeps at least one location.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      const outcome = await locationService.delete({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/stores");
        invalidate("/stores/:storeId");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id/levels");
      }
      return outcome;
    },
  );
