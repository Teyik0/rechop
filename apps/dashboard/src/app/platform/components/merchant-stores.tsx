import type * as PlatformModel from "@rechop/server/modules/platform/model";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";

import { Panel } from "../../../components/panel";
import { formatCount } from "../../../lib/format";
import { Money } from "./merchants-table";

export const MerchantStores = ({
  stores,
}: {
  stores: PlatformModel.merchantStore[];
}) => (
  <Panel title="Stores">
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-4">Store</TableHead>
          <TableHead className="hidden text-right sm:table-cell">
            Paid Orders
          </TableHead>
          <TableHead className="pr-4 text-right sm:pr-2">
            Sales<span className="hidden sm:inline">, 30 Days</span>
          </TableHead>
          <TableHead className="hidden pr-4 text-right sm:table-cell">
            Rechop Fees
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {stores.map(({ hosts, id, name, sales }) => (
          <TableRow className="hover:bg-transparent" key={id}>
            <TableCell className="w-full max-w-0 min-w-36 py-2.5 pl-4">
              <span className="block truncate font-medium">{name}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {hosts.join(", ") || "No site connected"}
              </span>
            </TableCell>
            <TableCell className="hidden text-right tabular-nums sm:table-cell">
              {formatCount(
                sales.reduce((total, { orders }) => total + orders, 0),
              )}
            </TableCell>
            <TableCell className="pr-4 text-right tabular-nums sm:pr-2">
              <Money of="amount" sales={sales} />
            </TableCell>
            <TableCell className="hidden pr-4 text-right tabular-nums sm:table-cell">
              <Money of="fees" sales={sales} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Panel>
);
