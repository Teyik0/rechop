import type { Tx } from "@rechop/server/lib/db";

import { discountCodeTable } from "../../../../drizzle/schema";
import { CODE_ALPHABET } from "../constants";
import type * as DiscountModel from "../model";

const randomCode = (prefix: string, length: number) =>
  prefix +
  Array.from(
    crypto.getRandomValues(new Uint32Array(length)),
    (n) => CODE_ALPHABET[n % CODE_ALPHABET.length],
  ).join("");

export async function addCodes(
  tx: Tx,
  discountId: string,
  { usageLimit, ...codes }: DiscountModel.codesBody,
) {
  const row = (code: string) => ({
    id: Bun.randomUUIDv7(),
    discountId,
    code,
    usageLimit,
  });
  if ("code" in codes) {
    await tx.insert(discountCodeTable).values(row(codes.code));
    return;
  }
  const generate = async (left: number): Promise<void> => {
    const added = await tx
      .insert(discountCodeTable)
      .values(
        Array.from({ length: left }, () =>
          row(randomCode(codes.prefix, codes.length)),
        ),
      )
      .onConflictDoNothing({
        target: [discountCodeTable.organizationId, discountCodeTable.code],
      })
      .returning({ id: discountCodeTable.id });
    if (added.length < left) {
      await generate(left - added.length);
    }
  };
  await generate(codes.count);
}
