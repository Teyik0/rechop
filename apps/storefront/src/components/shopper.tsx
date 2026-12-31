import type { AccountState, Data, Query, Rechop } from "@rechop/sdk";
import { createRechop } from "@rechop/sdk";
import { useAccount } from "@rechop/sdk/react";
import type { ReactNode } from "react";
import { createContext, use, useEffect, useMemo, useState } from "react";

import { useBackFromGoogle } from "../lib/sign-in";

const RETRY_MS = 5000;
const RETRY_MAX_MS = 30_000;

interface Shopper extends AccountState {
  googleInline: boolean;
  googleOffered: boolean;
  rechop: Rechop;
  setGoogleInline: (inline: boolean) => void;
  unread: boolean;
}

const Held = createContext<Shopper | null>(null);

const clients = new Map<string, Rechop>();

const clientOf = (storeId: string, apiUrl: string) => {
  const key = `${apiUrl} ${storeId}`;
  const known = clients.get(key);
  if (known) {
    return known;
  }
  const made = createRechop({ storeId, apiUrl });
  clients.set(key, made);
  return made;
};

export function ShopperProvider({
  apiUrl,
  children,
  googleOffered,
  storeId,
}: {
  apiUrl: string;
  children: ReactNode;
  googleOffered: boolean;
  storeId: string;
}) {
  const rechop = clientOf(storeId, apiUrl);
  const { customer, googleError } = useAccount(rechop);
  const [googleInline, setGoogleInline] = useState(false);
  const back = useBackFromGoogle();
  const unknown = customer === undefined && !back;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!unknown) {
      setLate(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (wait: number) => {
      timer = setTimeout(async () => {
        setLate(true);
        await rechop.account.refresh();
        if (timer) {
          again(Math.min(wait * 2, RETRY_MAX_MS));
        }
      }, wait);
    };
    again(RETRY_MS);
    return () => {
      clearTimeout(timer);
      timer = undefined;
    };
  }, [rechop, unknown]);
  const unread = unknown && late;
  const held = useMemo(
    () => ({
      customer,
      googleError,
      googleInline,
      googleOffered,
      rechop,
      setGoogleInline,
      unread,
    }),
    [customer, googleError, googleInline, googleOffered, rechop, unread],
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
