import { places } from "@rechop/server/lib/places";

import { AddressUnavailable } from "./errors";
import { limitSearches } from "./helpers/limit";
import type * as AddressModel from "./model";

export const addressService = {
  async suggest({
    userId,
    ...search
  }: AddressModel.suggestionsBody & { userId: string }) {
    return (await limitSearches(userId)) ?? (await places.suggest(search));
  },

  async read({
    userId,
    ...suggestion
  }: AddressModel.readBody & { userId: string }) {
    return (
      (await limitSearches(userId)) ??
      (await places.read(suggestion)) ??
      new AddressUnavailable()
    );
  },
};
