import type { AccountState, Data, Query, Rechop } from "@rechop/sdk";
import { useAccount } from "@rechop/sdk/react";
import type { ReactNode } from "react";
import { createContext, use, useEffect, useMemo, useState } from "react";

import { rechopOf } from "../lib/api";

interface Shopper extends AccountState {
  googleInline: boolean;
  googleOffered: boolean;
  rechop: Rechop;
  setGoogleInline: (inline: boolean) => void;
}

const Held = createContext<Shopper | null>(null);

export function ShopperProvider({
  children,
  googleOffered,
  storeId,
}: {
  children: ReactNode;
  googleOffered: boolean;
  storeId: string;
}) {
  const rechop = rechopOf(storeId);
  const { customer, googleError } = useAccount(rechop);
  const [googleInline, setGoogleInline] = useState(false);
  const held = useMemo(
    () => ({
      customer,
      googleError,
      googleInline,
      googleOffered,
      rechop,
      setGoogleInline,
    }),
    [customer, googleError, googleInline, googleOffered, rechop],
  );
  return <Held value={held}>{children}</Held>;
}

export const useShopper = () => {
  const held = use(Held);
  if (!held) {
    throw new Error("useShopper is read under ShopperProvider");
  }
  return held;
};

type Orders = Data<"accountOrders">;

export function useOrders(
  query: Query<"accountOrders">,
): Orders | null | undefined {
  const { customer, rechop } = useShopper();
  const customerId = customer?.id;
  const asked = JSON.stringify(query);
  const [read, setRead] = useState<{ of?: string; orders: Orders }>({
    orders: [],
  });
  useEffect(() => {
    if (!customerId) {
      return;
    }
    let current = true;
    const load = async () => {
      const { data } = await rechop.account.orders(JSON.parse(asked));
      if (current) {
        setRead({ of: `${customerId}:${asked}`, orders: data ?? [] });
      }
    };
    load();
    return () => {
      current = false;
    };
  }, [asked, customerId, rechop]);
  if (!customer) {
    return customer;
  }
  return read.of === `${customer.id}:${asked}` ? read.orders : undefined;
}
