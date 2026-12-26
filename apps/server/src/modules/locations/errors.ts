import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import { MAX_EXCEPTIONS, MAX_LOCATIONS } from "./constants";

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
  override readonly detail =
    "This location still holds stock: transfer it to another location first (transfer_stock)";
}

export class LocationInUse extends HTTPError.id("LOCATION_IN_USE", "Conflict") {
  static readonly constraints = ["23001:Fulfillment_locationId_fkey"];
  override readonly detail =
    "Orders reserved or shipped stock from this location: it stays as their record. Have the stores that sell from it sell from other locations instead (update_store).";
}

export class LastLocation extends HTTPError.id("LAST_LOCATION", "Conflict") {
  override readonly detail =
    "An organization keeps at least one stock location";
}

export class LastStoreLocation extends HTTPError.id(
  "LAST_STORE_LOCATION",
  "Conflict",
) {
  readonly stores: string[];

  constructor(stores: string[]) {
    super(
      `${stores.join(", ")} ${stores.length === 1 ? "sells" : "sell"} from this location alone: a store keeps at least one, so have it sell from another one first (update_store)`,
    );
    this.stores = stores;
  }

  override extension() {
    return { stores: this.stores };
  }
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

export class LocationLimit extends HTTPError.id("LOCATION_LIMIT", "Conflict") {
  static readonly constraints = ["23514:Location_limit_check"];
  override readonly detail = `An organization has at most ${MAX_LOCATIONS} stock locations`;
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

export class PickupNeedsPlace extends HTTPError.id(
  "PICKUP_NEEDS_PLACE",
  "Conflict",
) {
  static readonly constraints = ["23514:Location_pickup_check"];
  override readonly detail =
    "Customers collect orders only at a location with an address and opening hours: send both, or pickup null, in the same call";
}

export class PickupNotOffered extends unresolved("PICKUP_NOT_OFFERED") {
  constructor(locationId: string) {
    super(
      "delivery.locationId",
      `Customers of this store cannot collect their order at ${locationId}: pick one of the pickupLocations of the cart.`,
      { ids: [locationId] },
    );
  }
}

export class KitchenFull extends HTTPError.id("KITCHEN_FULL", "Conflict") {
  constructor() {
    super("The kitchen takes no more orders for this time");
  }
}

export class PickupTimeGone extends HTTPError.id(
  "PICKUP_TIME_GONE",
  "Conflict",
) {
  readonly times: Date[];

  constructor(times: Date[]) {
    super(
      times.length
        ? "This order can no longer be ready at this time: ask the customer to choose one of times"
        : "This location is closed for the days to come: no order can be collected there for now",
    );
    this.times = times;
  }

  override extension() {
    return { times: this.times };
  }
}

export class HoursMissing extends HTTPError.id("HOURS_MISSING", "Conflict") {
  override readonly detail =
    "An exception replaces the weekly hours, and this location has none: send hours in the same call";
}
