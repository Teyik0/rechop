import { expect } from "bun:test";

import { treaty } from "@elysia/eden";
import { apiUrl, authIssuer } from "@rechop/server/lib/env";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { auth } from "@rechop/server/plugins/auth.plugin";

import { testDb } from "../setup";
import { createSession, expectDefined } from "./helper";

export const REDIRECT_URI = "http://localhost:3000/admin/callback";
export const issuer = authIssuer(apiUrl);

let caller = 0;
export const newCallerAddress = () => {
  caller += 1;
  return `198.23.${Math.floor(caller / 250)}.${caller % 250}`;
};

export const organizationAs = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization;

export const createOwner = async () => {
  const { cookie, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own" },
  );
  expectDefined(organizationId);
  return { cookie, organizationId, userId };
};

export const join = async (
  organizationId: string,
  role: "owner" | "member",
) => {
  const { cookie, userId } = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  const member = await auth.api.addMember({
    body: { userId, organizationId, role },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return { cookie, userId, memberId: member.id };
};

export type Scope = "catalog:read" | "catalog:write" | "gallery:write";

export const connect = async (
  cookie: string,
  scopes: Scope[] = ["catalog:write", "gallery:write"],
  redirectUri = REDIRECT_URI,
) => {
  const { data, error } = await organizationAs(cookie)["connected-sites"].post({
    name: "Back-office",
    redirectUri,
    scopes,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

export const consent = (cookie: string, oauthQuery: string, accept = true) =>
  auth.handler(
    new Request(`${issuer}/oauth2/consent`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "cf-connecting-ip": newCallerAddress(),
      },
      body: JSON.stringify({ accept, oauth_query: oauthQuery }),
    }),
  );
