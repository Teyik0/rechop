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
import { PlusIcon } from "lucide-react";

import { Link } from "../../../../../../components/link";
import { ShipsNowhere } from "../../../../../../components/pickup";
import { ROW_LINK } from "../../../../../../components/row-link";
import { api } from "../../../../../../lib/api";
import { formatList, languageName, plural } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";

function Shipping({ store }: { store: StoreModel.storeListItem }) {
  const { shipping } = store;
  return (
    <Link className="relative z-10" to="/settings/shipping">
      {shipping.length ? (
        <span className="hover:underline">
          {m.stores_countries(plural(shipping.length))}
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
          {[m.stores_intro(), canCreate ? "" : m.stores_intro_owner()].join(
            " ",
          )}
        </p>
        {canCreate ? (
          <Button
            className="sm:ml-auto"
            nativeButton={false}
            render={<Link to="/settings/stores/new" />}
            size="sm"
          >
            <PlusIcon data-icon="inline-start" />
            {m.stores_new()}
          </Button>
        ) : null}
      </div>
      <div className="bg-card ring-foreground/10 overflow-hidden rounded-xl ring-1">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">{m.stores_store()}</TableHead>
              <TableHead>{m.stores_prices()}</TableHead>
              <TableHead className="hidden md:table-cell">
                {m.stores_languages()}
              </TableHead>
              <TableHead className="hidden md:table-cell">
                {m.common_nav_products()}
              </TableHead>
              <TableHead className="pr-4">{m.stores_ships_to()}</TableHead>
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
                        ? m.stores_shared_with({
                            stores: formatList(
                              store.sharesPricesWith.flatMap(
                                (id) => names.get(id) ?? [],
                              ),
                            ),
                          })
                        : m.stores_own_prices_short()}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-56 truncate md:table-cell">
                  {formatList(
                    store.locales.map(({ code }) => languageName(code)),
                  )}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  {store.assortment === "ALL"
                    ? m.stores_products_all()
                    : m.stores_products_selected()}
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
