import { timingSafeEqual } from "node:crypto";

import { db } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { and, eq, gt } from "drizzle-orm";

import { invitationTable } from "../../../../drizzle/schema";
import { INVITATION_PATH } from "../constants";

const invitationProof = (id: string, email: string) =>
  new Bun.CryptoHasher("sha256", env.BETTER_AUTH_SECRET)
    .update(`invitation:${id}:${email.toLowerCase()}`)
    .digest("base64url");

export const provesInvitation = (id: string, email: string, proof: string) => {
  const expected = Buffer.from(invitationProof(id, email));
  const given = Buffer.from(proof);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

export const opensInvitation = async (
  id: string,
  email: string,
  proof: string,
) =>
  provesInvitation(id, email, proof) &&
  (await db.$count(
    invitationTable,
    and(
      eq(invitationTable.id, id),
      eq(invitationTable.status, "pending"),
      gt(invitationTable.expiresAt, new Date()),
    ),
  )) > 0;

export const invitationLink = (id: string, email: string) => {
  const url = new URL(`${INVITATION_PATH}/${id}`, env.DASHBOARD_URL);
  url.searchParams.set("proof", invitationProof(id, email));
  return url.href;
};

export const dropExpiredInvitation = async ({
  invitation: { email, organizationId },
}: {
  invitation: { email: string; organizationId: string };
}) => {
  await db
    .delete(invitationTable)
    .where(
      and(
        eq(invitationTable.organizationId, organizationId),
        eq(invitationTable.email, email),
        eq(invitationTable.status, "pending"),
      ),
    );
};
