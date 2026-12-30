import { PACK_CONFLICTS } from "@rechop/server/modules/products/constants";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Badge } from "@rechop/ui/components/badge";

import { Link } from "../../../../../components/link";
import { problemLines } from "../../../../../components/toaster";
import { plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { STATUS } from "./products-query";
import { STATUS_BADGE } from "./products-table";

const PACK_CODES = Object.values(PACK_CONFLICTS);

export interface PackProblem {
  code: (typeof PACK_CODES)[number];
  detail?: string;
  ids?: string[];
}

export const isPackProblem = (value: unknown): value is PackProblem =>
  typeof value === "object" &&
  value !== null &&
  "code" in value &&
  PACK_CODES.some((code) => code === (value as { code: unknown }).code);

export interface Linked {
  id: string;
  name: string;
  slug: string | null;
  status?: keyof typeof STATUS_BADGE;
}

type Action = "archived" | "deleted" | "saved" | "unpublished";

export interface PackConflict {
  action?: Action;
  links: Linked[];
  problem: PackProblem;
}

export const conflictOf = (
  problem: PackProblem,
  known: (id: string) => Linked | undefined,
  action?: Action,
): PackConflict => ({
  action,
  links: (problem.ids ?? []).map(
    (id) => known(id) ?? { id, name: m.products_unknown(), slug: null },
  ),
  problem,
});

const IN_PACK = {
  archived: m.packs_in_pack_archived_title,
  deleted: m.packs_in_pack_deleted_title,
  saved: m.packs_in_pack_saved_title,
  unpublished: m.packs_in_pack_unpublished_title,
} satisfies Record<Action, unknown>;

function texts(
  problem: PackProblem,
  name: string,
  action: Action,
  count: number,
) {
  switch (problem.code) {
    case "PRODUCT_IN_BUNDLE":
      return [
        IN_PACK[action]({ name }),
        action === "deleted"
          ? m.packs_in_pack_delete(plural(count))
          : m.packs_in_pack_hide(plural(count)),
      ] as const;
    case "BUNDLE_COMPONENT_UNPUBLISHED":
      return [
        m.packs_unpublished_title({ name }),
        m.packs_unpublished(),
      ] as const;
    case "BUNDLE_COMPONENT_ARCHIVED":
      return [m.packs_archived_title({ name }), m.packs_archived()] as const;
    case "STOCK_IN_BUNDLE":
      return [m.packs_stock_used_title(), m.packs_stock_used()] as const;
    case "COLLECTION_IN_BUNDLE":
      return [
        m.packs_collection_used_title(),
        m.packs_collection_used(),
      ] as const;
    default:
      return [name, problemLines(problem).join("\n")] as const;
  }
}

export function PackConflictDialog({
  conflict,
  onClose,
  subject,
}: {
  conflict: PackConflict | null;
  onClose: () => void;
  subject: string;
}) {
  const links = conflict?.links ?? [];
  const [title, description] = conflict
    ? texts(conflict.problem, subject, conflict.action ?? "saved", links.length)
    : ["", ""];
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open={conflict !== null}
    >
      <AlertDialogContent className="data-[size=default]:sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="first-letter:uppercase">
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {links.length ? (
          <ul className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            {links.map((link) => (
              <li
                className="odd:bg-muted/60 flex min-w-0 items-center justify-between gap-3 rounded-md px-2 py-1.5"
                key={link.id}
              >
                {link.slug ? (
                  <Link
                    className="min-w-0 truncate font-medium underline-offset-4 first-letter:uppercase hover:underline"
                    onClick={onClose}
                    params={{ slug: link.slug }}
                    to="/products/:slug"
                  >
                    {link.name}
                  </Link>
                ) : (
                  <span className="min-w-0 truncate first-letter:uppercase">
                    {link.name}
                  </span>
                )}
                {link.status ? (
                  <Badge className={STATUS_BADGE[link.status]}>
                    {STATUS[link.status]()}
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_close()}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
