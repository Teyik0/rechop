import "@teyik0/furin/server-only";
import { AsyncLocalStorage } from "node:async_hooks";

import { organizationIn } from "./links";

const requested = new AsyncLocalStorage<string | undefined>();

type Handler = (
  request: Request,
  ...rest: unknown[]
) => Response | Promise<Response>;

export const withOrganization =
  (handler: Handler): Handler =>
  (request, ...rest) =>
    requested.run(organizationIn(new URL(request.url).pathname), () =>
      handler(request, ...rest),
    );

export const requestedOrganization = () => requested.getStore();
