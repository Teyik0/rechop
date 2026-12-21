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
import { Link } from "@teyik0/furin/link";

import { label } from "../../../../lib/format";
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

export interface PackConflict {
  action?: string;
  links: Linked[];
  problem: PackProblem;
}

export const conflictOf = (
  problem: PackProblem,
  known: (id: string) => Linked | undefined,
  action?: string,
): PackConflict => ({
  action,
  links: (problem.ids ?? []).map(
    (id) => known(id) ?? { id, name: "Unknown product", slug: null },
  ),
  problem,
});

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

function texts(
  problem: PackProblem,
  subject: string,
  action: string,
  count: number,
) {
  switch (problem.code) {
    case "PRODUCT_IN_BUNDLE":
      return [
        `${subject} can’t be ${action}`,
        action === "deleted"
          ? `It’s in ${plural(count, "pack")}, whatever their status. Take it out of their items, then try again.`
          : `It’s in ${plural(count, "pack")}. Remove it from them, or archive or unpublish the packs first, then try again.`,
      ] as const;
    case "BUNDLE_COMPONENT_UNPUBLISHED":
      return [
        `${subject} can’t be published yet`,
        "A published pack holds only published products. Publish these first, or keep the pack as a draft.",
      ] as const;
    case "BUNDLE_COMPONENT_ARCHIVED":
      return [
        `${subject} holds archived products`,
        "A pack never holds an archived product. Unarchive these, or take them out of the pack.",
      ] as const;
    case "BUNDLE_COMPONENT_UNPRICED":
      return [
        `${subject} can’t be archived yet`,
        "These products are published without a price, and only this pack keeps them on sale. Price or unpublish them first, or keep the pack as a draft.",
      ] as const;
    case "STOCK_IN_BUNDLE":
      return [
        "A pack uses this stock",
        "Take it out of the packs that hold it, then try again.",
      ] as const;
    case "COLLECTION_IN_BUNDLE":
      return [
        "A pack offers this collection",
        "Take it out of the pack slots that offer it, then try again.",
      ] as const;
    default:
      return [subject, problem.detail ?? ""] as const;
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
                    {label(link.status)}
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Close</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
