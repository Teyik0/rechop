import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Button } from "@rechop/ui/components/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { useQuery } from "@teyik0/furin/client";
import { Link } from "@teyik0/furin/link";
import { PlusIcon } from "lucide-react";

import { ShipsNowhere } from "../../../../../components/pickup";
import { ROW_LINK } from "../../../../../components/row-link";
import { api } from "../../../../../lib/api";
import { formatCount, formatList } from "../../../../../lib/format";
import { languageName } from "../../../../../lib/locales";

function Shipping({ store }: { store: StoreModel.storeListItem }) {
  const { shipping } = store;
  return (
    <Link className="relative z-10" to="/settings/shipping">
      {shipping.length ? (
        <span className="hover:underline">
          {formatCount(shipping.length)}{" "}
          {shipping.length === 1 ? "country" : "countries"}
        </span>
      ) : (
        <ShipsNowhere store={store} />
      )}
    </Link>
  );
}

export function StoresTable({ canCreate }: { canCreate: boolean }) {
  const { data: stores = [] } = useQuery(api.stores.get.live());
  const names = new Map(stores.map(({ id, name }) => [id, name]));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          Your stores share one catalog, and each has its own prices, languages,
          orders and carts.
          {canCreate ? null : " Only an owner creates a store."}
        </p>
        {canCreate ? (
          <Button
            className="sm:ml-auto"
            nativeButton={false}
            render={<Link to="/settings/stores/new" />}
            size="sm"
          >
            <PlusIcon data-icon="inline-start" />
            New Store
          </Button>
        ) : null}
      </div>
      <div className="bg-card ring-foreground/10 overflow-hidden rounded-xl ring-1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">Store</TableHead>
              <TableHead>Prices</TableHead>
              <TableHead className="hidden md:table-cell">Languages</TableHead>
              <TableHead className="hidden md:table-cell">Products</TableHead>
              <TableHead className="pr-4">Ships To</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stores.map((store) => (
              <TableRow className="relative" key={store.id}>
                <TableCell className="max-w-64 pl-4">
                  <div className="grid">
                    <Link
                      className={`truncate font-medium ${ROW_LINK}`}
                      params={{ id: store.id }}
                      to="/settings/stores/:id"
                    >
                      {store.name}
                    </Link>
                    <span className="text-muted-foreground truncate text-xs">
                      {store.handle}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="max-w-64">
                  <div className="grid">
                    <span>{store.currency}</span>
                    <span className="text-muted-foreground truncate text-xs">
                      {store.sharesPricesWith.length
                        ? `Shared with ${formatList(store.sharesPricesWith.flatMap((id) => names.get(id) ?? []))}`
                        : "Its own"}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-56 truncate md:table-cell">
                  {formatList(
                    store.locales.map(({ code }) => languageName(code)),
                  )}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  {store.assortment === "ALL" ? "All" : "Selected"}
                </TableCell>
                <TableCell className="pr-4">
                  <Shipping store={store} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
