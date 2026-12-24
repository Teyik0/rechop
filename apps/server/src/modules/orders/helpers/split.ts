interface Taken {
  id: string;
  inventoryId: string;
  locationId: string;
  orderItemId: string;
  quantity: number;
}

interface Untracked {
  id: string;
  orderItemId: string;
  quantity: number;
}

export function splitParcels(
  orderId: string,
  { taken, untracked }: { taken: Taken[]; untracked: Untracked[] },
  firstLocation: string | undefined,
  newId: () => string,
) {
  const home = taken[0]?.locationId ?? firstLocation;
  if (!home) {
    throw new Error("A store always sells from one location");
  }
  const parcels = new Map<string, string>();
  const parcelAt = (locationId: string) => {
    const id = parcels.get(locationId) ?? newId();
    parcels.set(locationId, id);
    return id;
  };
  const stock = [
    ...taken.map(({ locationId, ...row }) => ({
      ...row,
      fulfillmentId: parcelAt(locationId),
    })),
    ...untracked.map((row) => ({ ...row, fulfillmentId: parcelAt(home) })),
  ];
  return {
    fulfillments: [...parcels].map(([locationId, id]) => ({
      id,
      locationId,
      orderId,
    })),
    stock,
  };
}
