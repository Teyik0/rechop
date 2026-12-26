import { purge, tag } from "@rechop/server/lib/cdn";
import {
  allOrNothing,
  catchConstraints,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
import { and, asc, eq, ne, or, sql } from "drizzle-orm";
import { status } from "elysia";

import { inventoryLevelTable, locationTable } from "../../../drizzle/schema";
import { patchProblem, VersionConflict } from "../errors";
import { fillShelves } from "../products/helpers/shelf-fill";
import type { ExpectedVersion } from "../shared";
import type { Shop } from "../stores/helpers/queries";
import {
  ExceptionDates,
  ExceptionsOverlap,
  LastLocation,
  LastStoreLocation,
  LocationHoldsStock,
  LocationInUse,
  LocationLimit,
  LocationNameTaken,
  LocationNotFound,
  PickupNeedsPlace,
} from "./errors";
import { dropEmptyLevels } from "./helpers/levels";
import {
  planExceptions,
  readPublished,
  storesShowing,
  writeExceptions,
} from "./helpers/opening";
import { createLocation, onlySellers, readLocations } from "./helpers/pools";
import { lockSellers, moveSellers, planSellers } from "./helpers/sellers";
import type * as LocationModel from "./model";

export const locationService = {
  async list({ organizationId }: { organizationId: string }) {
    return await withTenant(
      organizationId,
      (tx) => readLocations(tx),
      SNAPSHOT,
    );
  },

  async get({
    organizationId,
    locationId,
  }: LocationModel.locationParams & { organizationId: string }) {
    const [location] = await withTenant(
      organizationId,
      (tx) => readLocations(tx, locationId),
      SNAPSHOT,
    );
    return location ?? new LocationNotFound();
  },

  async post({
    organizationId,
    name,
  }: LocationModel.postBody & { organizationId: string }) {
    const location = await catchConstraints(
      [LocationNameTaken, LocationLimit],
      withTenant(organizationId, async (tx) => {
        const id = await createLocation(tx, name);
        const [created] = await readLocations(tx, id);
        return created as LocationModel.locationResult;
      }),
    );
    return location instanceof Error ? location : status("Created", location);
  },

  async published({ id, organizationId }: Shop) {
    return await withTenant(
      organizationId,
      (tx) => readPublished(tx, id),
      SNAPSHOT,
    );
  },

  async patch({
    organizationId,
    locationId,
    expectedVersion,
    exceptions = {},
    stores = {},
    ...fields
  }: ExpectedVersion &
    LocationModel.locationParams &
    LocationModel.patchBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [LocationNameTaken, ExceptionDates, ExceptionsOverlap, PickupNeedsPlace],
      allOrNothing(organizationId, async (tx) => {
        const sellers = await lockSellers(tx, locationId, stores);
        const [found] = await tx
          .select({
            version: locationTable.version,
            name: locationTable.name,
            address: locationTable.address,
            hours: locationTable.hours,
            pickup: locationTable.pickup,
            alertEmail: locationTable.alertEmail,
          })
          .from(locationTable)
          .where(eq(locationTable.id, locationId))
          .for("no key update");
        if (!found) {
          return new LocationNotFound();
        }
        const { version, ...location } = found;
        if (version !== expectedVersion) {
          return new VersionConflict("location", expectedVersion, version);
        }
        const next = { ...location, ...fields };
        const { problems, ...plan } = await planExceptions(
          tx,
          locationId,
          next.hours,
          exceptions,
        );
        const { moved, ...sold } = planSellers(locationId, sellers, stores);
        const problem = patchProblem([...problems, ...sold.problems]);
        if (problem) {
          return problem;
        }
        const raced = await moveSellers(tx, moved);
        if (raced instanceof Error) {
          return patchProblem([raced]);
        }
        const edited = await writeExceptions(tx, locationId, plan);
        const changed =
          edited || moved.length > 0 || !Bun.deepEquals(location, next);
        if (changed) {
          await tx
            .update(locationTable)
            .set({
              ...next,
              alertsFrom:
                next.alertEmail && !location.alertEmail
                  ? sql`now()`
                  : undefined,
              version: version + 1,
            })
            .where(eq(locationTable.id, locationId));
        }
        const shown = Boolean(location.hours ?? next.hours);
        const [read] = await readLocations(tx, locationId);
        const showing =
          changed && shown ? await storesShowing(tx, locationId) : [];
        return {
          location: read as LocationModel.locationResult,
          resold: moved.length > 0,
          stale: [...new Set([...showing, ...moved.map(({ id }) => id)])],
        };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    await purge(organizationId, { stale: outcome.stale.map(tag.store) });
    if (outcome.resold) {
      await fillShelves(organizationId);
    }
    return outcome.location;
  },

  async delete({
    organizationId,
    locationId,
  }: LocationModel.locationParams & { organizationId: string }) {
    const outcome = await catchConstraints(
      [LocationInUse],
      withTenant(organizationId, async (tx) => {
        const locations = await tx
          .select({ id: locationTable.id, hours: locationTable.hours })
          .from(locationTable)
          .orderBy(asc(locationTable.id))
          .for("update");
        const location = locations.find(({ id }) => id === locationId);
        if (!location) {
          return new LocationNotFound();
        }
        if (locations.length === 1) {
          return new LastLocation();
        }
        const alone = await onlySellers(tx, locationId);
        if (alone.length) {
          return new LastStoreLocation(alone);
        }
        const [held] = await tx
          .select({ id: inventoryLevelTable.inventoryId })
          .from(inventoryLevelTable)
          .where(
            and(
              eq(inventoryLevelTable.locationId, locationId),
              or(
                ne(inventoryLevelTable.onHand, 0),
                ne(inventoryLevelTable.reserved, 0),
              ),
            ),
          )
          .limit(1);
        if (held) {
          return new LocationHoldsStock();
        }
        await dropEmptyLevels(tx, locationId);
        const stale = location.hours ? await storesShowing(tx, locationId) : [];
        await tx.delete(locationTable).where(eq(locationTable.id, locationId));
        return { stale };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    await purge(organizationId, { stale: outcome.stale.map(tag.store) });
    return status("OK");
  },
};
