import { tag } from "@spice-world/server/lib/cdn";
import { db } from "@spice-world/server/lib/db";
import { eq } from "drizzle-orm";

import { attributeTable } from "../../../../drizzle/schema";

export const attributeTags = (categoryId: string) => [
  tag.attributes,
  tag.categories,
  tag.category(categoryId),
];

export const categoryOf = async (attributeId: string) => {
  const [attribute] = await db
    .select({ categoryId: attributeTable.categoryId })
    .from(attributeTable)
    .where(eq(attributeTable.id, attributeId));
  return attribute?.categoryId;
};
