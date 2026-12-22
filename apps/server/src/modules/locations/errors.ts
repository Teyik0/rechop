import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import { MAX_EXCEPTIONS, MAX_LOCATIONS, MAX_STOCK_POOLS } from "./constants";

export class LocationNotFound extends HTTPError.id(
  "LOCATION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This stock location does not exist";
}

export class LocationNameTaken extends HTTPError.id(
  "LOCATION_NAME_TAKEN",
  "Conflict",
) {
  static readonly constraints = ["23505:Location_organizationId_name_key"];
  override readonly detail = "Another stock location already has this name";
}

export class LocationHoldsStock extends HTTPError.id(
  "LOCATION_HOLDS_STOCK",
  "Conflict",
) {
  static readonly constraints = ["23001:InventoryLevel_locationId_fkey"];
  override readonly detail =
    "This location still holds stock: transfer it to another location first (transfer_stock)";
}

export class LocationInUse extends HTTPError.id("LOCATION_IN_USE", "Conflict") {
  static readonly constraints = ["23001:Fulfillment_locationId_fkey"];
  override readonly detail =
    "Orders reserved or shipped stock from this location: it stays as their record. Take it out of the stock pools instead (update_stock_pool).";
}

export class LastLocation extends HTTPError.id("LAST_LOCATION", "Conflict") {
  override readonly detail =
    "An organization keeps at least one stock location";
}

export class LastPoolLocation extends HTTPError.id(
  "LAST_POOL_LOCATION",
  "Conflict",
) {
  override readonly detail =
    "A stock pool sells from this location alone: give the pool another location first (update_stock_pool)";
}

export class LocationUnknown extends unresolved("LOCATION_NOT_FOUND") {
  constructor(field: string, ids: string[]) {
    super(
      field,
      `There is no stock location ${ids.join(", ")}. Use location ids from list_locations.`,
      { ids },
    );
  }
}

export class SameLocation extends HTTPError.id(
  "SAME_LOCATION",
  "Unprocessable Content",
) {
  override readonly detail =
    "A transfer moves stock between two different locations";
}

export class StockPoolNotFound extends HTTPError.id(
  "STOCK_POOL_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This stock pool does not exist";
}

export class StockPoolNameTaken extends HTTPError.id(
  "STOCK_POOL_NAME_TAKEN",
  "Conflict",
) {
  static readonly constraints = ["23505:StockPool_organizationId_name_key"];
  override readonly detail = "Another stock pool already has this name";
}

export class StockPoolInUse extends HTTPError.id(
  "STOCK_POOL_IN_USE",
  "Conflict",
) {
  static readonly constraints = [
    "23001:Store_stockPoolId_fkey",
    "23001:Store_shelf_fkey",
  ];
  override readonly detail =
    "Stores sell from this stock pool: move them to another pool first (update_store)";
}

export class LastStockPool extends HTTPError.id("LAST_STOCK_POOL", "Conflict") {
  override readonly detail = "An organization keeps at least one stock pool";
}

export class StockPoolUnknown extends unresolved("STOCK_POOL_NOT_FOUND") {
  constructor(id: string) {
    super(
      "stockPoolId",
      `There is no stock pool ${id}. Use a pool id from list_stock_pools.`,
      { ids: [id] },
    );
  }
}

export class LocationLimit extends HTTPError.id("LOCATION_LIMIT", "Conflict") {
  static readonly constraints = ["23514:Location_limit_check"];
  override readonly detail = `An organization has at most ${MAX_LOCATIONS} stock locations`;
}

export class StockPoolLimit extends HTTPError.id(
  "STOCK_POOL_LIMIT",
  "Conflict",
) {
  static readonly constraints = ["23514:StockPool_limit_check"];
  override readonly detail = `An organization has at most ${MAX_STOCK_POOLS} stock pools`;
}

export class ExceptionUnknown extends unresolved("EXCEPTION_NOT_FOUND") {
  constructor(operation: "delete" | "update", ids: string[]) {
    super(
      `exceptions.${operation}`,
      `This location has no current or coming exception ${ids.join(", ")}. Use exception ids from list_locations.`,
      { ids },
    );
  }
}

export class ExceptionPast extends unresolved("EXCEPTION_PAST") {
  constructor(operation: "create" | "update", endsOn: string, today: string) {
    super(
      `exceptions.${operation}`,
      `An exception that ends on ${endsOn} is already over: it is ${today} at this location. Check the year.`,
    );
  }
}

export class ExceptionDates extends HTTPError.id(
  "EXCEPTION_DATES",
  "Unprocessable Content",
) {
  static readonly constraints = ["23514:LocationException_dates_check"];
  override readonly detail = "An exception ends on or after the day it starts";
}

export class ExceptionsOverlap extends HTTPError.id(
  "EXCEPTIONS_OVERLAP",
  "Conflict",
) {
  static readonly constraints = ["23P01:LocationException_overlap"];
  override readonly detail =
    "Two exceptions of this location would share a day: change or delete one of them in the same call";
}

export class ExceptionLimit extends HTTPError.id(
  "EXCEPTION_LIMIT",
  "Conflict",
) {
  override readonly detail = `A location has at most ${MAX_EXCEPTIONS} current and coming exceptions`;
}

export class HoursMissing extends HTTPError.id("HOURS_MISSING", "Conflict") {
  override readonly detail =
    "An exception replaces the weekly hours, and this location has none: send hours in the same call";
}
