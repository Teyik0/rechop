import { createRechop } from "@rechop/sdk";
import { hydrateRoot } from "react-dom/client";

import type { ShopProps } from "./react";
import { Shop } from "./react";

declare const RECHOP_STORE_ID: string;
declare const RECHOP_API_URL: string;

const root = document.querySelector("#root");
const props = document.querySelector("#props");
if (root && props) {
  const rechop = createRechop({
    storeId: RECHOP_STORE_ID,
    apiUrl: RECHOP_API_URL,
  });
  const loaded = JSON.parse(props.textContent ?? "{}") as Omit<
    ShopProps,
    "rechop"
  >;
  hydrateRoot(root, <Shop {...loaded} rechop={rechop} />);
}
