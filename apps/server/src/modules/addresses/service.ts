import { places } from "@rechop/server/lib/places";
import { overLimit } from "@rechop/server/lib/rate-limit";

import { AddressLimitReached, AddressUnavailable } from "./errors";
import type * as AddressModel from "./model";

export const addressService = {
  async suggest({
    userId,
    ...search
  }: AddressModel.suggestionsBody & { userId: string }) {
    const over = await overLimit("address:user", userId);
    return over
      ? new AddressLimitReached(over.resetAt)
      : await places.suggest(search);
  },

  async read({
    userId,
    ...suggestion
  }: AddressModel.readBody & { userId: string }) {
    const over = await overLimit("address:user", userId);
    if (over) {
      return new AddressLimitReached(over.resetAt);
    }
    return (await places.read(suggestion)) ?? new AddressUnavailable();
  },
};
