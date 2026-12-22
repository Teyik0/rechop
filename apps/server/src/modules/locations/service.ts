import { purge, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { asc, eq } from "drizzle-orm";
import { status } from "elysia";

import {
  inventoryLevelTable,
  locationTable,
  stockPoolTable,
} from "../../../drizzle/schema";
import { patchProblem, VersionConflict } from "../errors";
import { fillShelves, restartShelves } from "../products/helpers/shelf-fill";
import type { ExpectedVersion } from "../shared";
import type { Shop } from "../stores/helpers/queries";
import {
  ExceptionDates,
  ExceptionsOverlap,
  LastLocation,
  LastPoolLocation,
  LastStockPool,
  LocationHoldsStock,
  LocationInUse,
  LocationLimit,
  LocationNameTaken,
  LocationNotFound,
  LocationUnknown,
  StockPoolInUse,
  StockPoolLimit,
  StockPoolNameTaken,
  StockPoolNotFound,
} from "./errors";
import { dropEmptyLevels } from "./helpers/levels";
import {
  planExceptions,
  readPublished,
  storesShowing,
  writeExceptions,
} from "./helpers/opening";
import {
  poolLocationsSet,
  readLocations,
  readPools,
  soleLocation,
} from "./helpers/pools";
import { lockLocations } from "./helpers/queries";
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
        const id = Bun.randomUUIDv7();
        await tx.insert(locationTable).values({ id, name });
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
    ...fields
  }: ExpectedVersion &
    LocationModel.locationParams &
    LocationModel.patchBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [LocationNameTaken, ExceptionDates, ExceptionsOverlap],
      withTenant(organizationId, async (tx) => {
        const [found] = await tx
          .select({
            version: locationTable.version,
            name: locationTable.name,
            address: locationTable.address,
            hours: locationTable.hours,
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
        const problem = patchProblem(problems);
        if (problem) {
          return problem;
        }
        const edited = await writeExceptions(tx, locationId, next.hours, plan);
        const changed = edited || !Bun.deepEquals(location, next);
        if (changed) {
          await tx
            .update(locationTable)
            .set({ ...next, version: version + 1 })
            .where(eq(locationTable.id, locationId));
        }
        const shown = Boolean(location.hours ?? next.hours);
        const [read] = await readLocations(tx, locationId);
        return {
          location: read as LocationModel.locationResult,
          stale: changed && shown ? await storesShowing(tx, locationId) : [],
        };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    await purge(organizationId, { stale: outcome.stale.map(tag.store) });
    return outcome.location;
  },

  async delete({
    organizationId,
    locationId,
  }: LocationModel.locationParams & { organizationId: string }) {
    const outcome = await catchConstraints(
      [LocationHoldsStock, LocationInUse],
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
        if (await soleLocation(tx, locationId)) {
          return new LastPoolLocation();
        }
        const [held] = await tx
          .select({ id: inventoryLevelTable.inventoryId })
          .from(inventoryLevelTable)
          .where(eq(inventoryLevelTable.locationId, locationId))
          .limit(1);
        if (held) {
          await dropEmptyLevels(tx, locationId);
        }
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

export const stockPoolService = {
  async list({ organizationId }: { organizationId: string }) {
    return await withTenant(organizationId, (tx) => readPools(tx), SNAPSHOT);
  },

  async get({
    organizationId,
    stockPoolId,
  }: LocationModel.stockPoolParams & { organizationId: string }) {
    const [pool] = await withTenant(
      organizationId,
      (tx) => readPools(tx, stockPoolId),
      SNAPSHOT,
    );
    return pool ?? new StockPoolNotFound();
  },

  async post({
    organizationId,
    name,
    locations,
  }: LocationModel.poolPostBody & { organizationId: string }) {
    const pool = await catchConstraints(
      [StockPoolNameTaken, StockPoolLimit],
      withTenant(organizationId, async (tx) => {
        const known = await lockLocations(tx, locations, "update");
        const missing = locations.filter(
          (locationId) => !known.has(locationId),
        );
        if (missing.length) {
          return new LocationUnknown("locations", missing);
        }
        const id = Bun.randomUUIDv7();
        await tx.insert(stockPoolTable).values({ id, name });
        await poolLocationsSet(tx, id, locations);
        const [created] = await readPools(tx, id);
        return created as LocationModel.stockPoolResult;
      }),
    );
    return pool instanceof Error ? pool : status("Created", pool);
  },

  async patch({
    organizationId,
    stockPoolId,
    name,
    locations,
  }: LocationModel.stockPoolParams &
    LocationModel.poolPatchBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [StockPoolNameTaken],
      withTenant(organizationId, async (tx) => {
        const [pool] = await tx
          .select({ name: stockPoolTable.name })
          .from(stockPoolTable)
          .where(eq(stockPoolTable.id, stockPoolId))
          .for("update");
        if (!pool) {
          return new StockPoolNotFound();
        }
        const placed = locations
          ? await poolLocationsSet(tx, stockPoolId, locations)
          : { changed: false, moved: false };
        if (placed instanceof Error) {
          return placed;
        }
        if (placed.changed || (name !== undefined && name !== pool.name)) {
          await tx
            .update(stockPoolTable)
            .set({ name: name ?? pool.name })
            .where(eq(stockPoolTable.id, stockPoolId));
        }
        if (placed.moved) {
          await restartShelves(tx, stockPoolId);
        }
        const [read] = await readPools(tx, stockPoolId);
        return { ...placed, pool: read as LocationModel.stockPoolResult };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    if (outcome.changed) {
      await purge(organizationId, {
        stale: outcome.pool.stores.map(tag.store),
      });
    }
    if (outcome.moved) {
      await fillShelves(organizationId);
    }
    return outcome.pool;
  },

  async delete({
    organizationId,
    stockPoolId,
  }: LocationModel.stockPoolParams & { organizationId: string }) {
    return await catchConstraints(
      [StockPoolInUse],
      withTenant(organizationId, async (tx) => {
        const pools = await tx
          .select({ id: stockPoolTable.id })
          .from(stockPoolTable)
          .orderBy(asc(stockPoolTable.id))
          .for("update");
        if (!pools.some(({ id }) => id === stockPoolId)) {
          return new StockPoolNotFound();
        }
        if (pools.length === 1) {
          return new LastStockPool();
        }
        await tx
          .delete(stockPoolTable)
          .where(eq(stockPoolTable.id, stockPoolId));
        return status("OK");
      }),
    );
  },
};
