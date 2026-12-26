import type {
  relayPoint,
  relaySearch,
} from "@rechop/server/modules/carriers/model";
import { useRef, useState, useTransition } from "react";

import { api } from "../../../lib/api";
import { cartError, codeOf } from "../../../lib/cart";

interface Found {
  error?: string;
  near?: relaySearch;
  points: relayPoint[];
}

export function useRelaySearch(storeId: string) {
  const [found, setFound] = useState<Found>({ points: [] });
  const [pending, start] = useTransition();
  const latest = useRef(0);
  const search = (near: relaySearch) => {
    latest.current += 1;
    const read = latest.current;
    start(async () => {
      const { data, error } = await api
        .stores({ storeId })
        ["relay-points"].post({ near });
      if (read === latest.current) {
        setFound(
          error
            ? { error: cartError(codeOf(error.value)), near, points: [] }
            : { near, points: data },
        );
      }
    });
  };
  const open = (saved?: relaySearch) => {
    const near = found.near ?? saved;
    if (near && !found.points.length) {
      search(near);
    }
  };
  return { ...found, open, pending, search };
}

export type RelaySearch = ReturnType<typeof useRelaySearch>;
