import { withTenant } from "@rechop/server/lib/db";
import { countUse, giveBack } from "@rechop/server/lib/rate-limit";
import { toolDefinition } from "@tanstack/ai";
import { Value } from "typebox/value";

import { t } from "../shared";
import { PLANS } from "../subscriptions/constants";
import { planOf } from "../subscriptions/helpers/plan";
import { MAX_WEB_RESULT_CHARS, MAX_WEB_RESULTS, SEARCH_WEB } from "./constants";

const SEARCH_MS = 15_000;

const MAX_DATE_MS = 8_640_000_000_000_000;

const asked = t.ObjectClosed({
  query: t.String({
    minLength: 1,
    maxLength: 500,
    description:
      "Leaves Rechop for a search engine: never a name, an email or an address of a person, nor a figure of the store.",
  }),
});

const found = t.Object({
  results: t.Array(
    t.Object({
      url: t.String({ pattern: "^https://" }),
      title: t.Optional(t.String()),
      content: t.Optional(t.String()),
      time: t.Optional(t.Object({ published: t.Optional(t.Number()) })),
    }),
    { maxItems: 100 },
  ),
});

const dayOf = (published = 0) =>
  published > 0 && published <= MAX_DATE_MS
    ? new Date(published).toISOString().slice(0, 10)
    : undefined;

const countSearch = async (organizationId: string) => {
  const { searches } = PLANS[await withTenant(organizationId, planOf)];
  const team = await countUse(
    "web-search:organization",
    organizationId,
    1,
    searches,
  );
  if (team.over) {
    throw new Error(
      `The team has made its ${searches} web searches of the day, the limit of its plan. Do not try again: answer without the web, and say so.`,
    );
  }
  const refundTeam = () =>
    giveBack("web-search:organization", organizationId, team.resetAt);
  const everyone = await countUse("web-search:platform");
  if (everyone.over) {
    await refundTeam();
    throw new Error(
      "Web search has reached its daily limit for all merchants. Do not try again: answer without the web, and say so.",
    );
  }
  return () =>
    Promise.all([
      refundTeam(),
      giveBack("web-search:platform", "", everyone.resetAt),
    ]);
};

const search = async (apiKey: string, query: string) => {
  try {
    const response = await fetch("https://opencode.ai/console/api/websearch", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: query.trim() }),
      signal: AbortSignal.timeout(SEARCH_MS),
    });
    if (!response.ok) {
      throw new Error(`Web search answered ${response.status}`);
    }
    const body: unknown = await response.json();
    if (!Value.Check(found, body)) {
      throw new Error("Web search answered in an unknown shape");
    }
    return body.results;
  } catch (error) {
    console.error("A web search failed", error);
    return null;
  }
};

export const searchWeb = (apiKey: string, organizationId: string) =>
  toolDefinition({
    name: SEARCH_WEB,
    description:
      "Search the public web, for what neither the store nor Rechop's guide can tell: a market price, a rule, a supplier, facts about a product. It returns passages of a few pages with their addresses; it cannot open an address.",
    inputSchema: asked,
  }).server(async (input) => {
    const { query } = Value.Parse(asked, input);
    const refund = await countSearch(organizationId);
    const results = await search(apiKey, query);
    if (!results) {
      await refund();
      throw new Error(
        "Web search does not answer right now. Answer without the web, and say so.",
      );
    }
    return results
      .slice(0, MAX_WEB_RESULTS)
      .map(({ content, time, title, url }) => ({
        url,
        title,
        published: dayOf(time?.published),
        content: content?.slice(0, MAX_WEB_RESULT_CHARS),
      }));
  });
