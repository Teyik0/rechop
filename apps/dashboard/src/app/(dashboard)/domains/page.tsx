import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { StoreSites } from "./components/store-sites";

export const route = defineRoute("/(dashboard)/domains/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const sites = (async () => {
      const { data, error } = await api.stores.get.live({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({ sites });
  })
  .head(() => ({ meta: [{ title: "Domains — Rechop" }] }))
  .page(({ sites }) => (
    <Page title="Domains">
      <Await fallback={<ListSkeleton />} resolve={sites}>
        {() => <StoreSites />}
      </Await>
    </Page>
  ));
