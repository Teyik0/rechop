import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { useQuery } from "@teyik0/furin/client";

import { api } from "../lib/api";
import { m } from "../paraglide/messages";

type Sells = Pick<StoreModel.storeListItem, "locations">;

export function useCollects({ locations: sold }: Sells) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  return locations.some(({ id, pickup }) => pickup && sold.includes(id));
}

export function ShipsNowhere({ store }: { store: Sells }) {
  return useCollects(store) ? (
    <Badge variant="secondary">{m.common_pickup_only()}</Badge>
  ) : (
    <Badge variant="destructive">{m.common_ships_nowhere()}</Badge>
  );
}
