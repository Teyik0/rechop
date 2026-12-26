import { useRouteContext } from "@tanstack/react-router";

import { textsOf } from "./texts";

export const useShop = () => {
  const context = useRouteContext({ from: "/{-$locale}" });
  return { ...context, texts: textsOf(context.locale) };
};
