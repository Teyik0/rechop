import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { useQuery } from "@teyik0/furin/client";

import { api } from "../lib/api";

type Sells = Pick<StoreModel.storeListItem, "locations">;

export function useCollects({ locations: sold }: Sells) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  return locations.some(({ id, pickup }) => pickup && sold.includes(id));
}

export function ShipsNowhere({ store }: { store: Sells }) {
  return useCollects(store) ? (
    <Badge variant="secondary">Pickup only</Badge>
  ) : (
    <Badge variant="destructive">Ships nowhere</Badge>
  );
}
