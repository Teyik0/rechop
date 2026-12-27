import type { languageCode } from "@rechop/server/modules/locales/model";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import {
  CONFIRMED_LOGIN_METHODS,
  LOGIN_METHOD_COOKIE,
} from "@rechop/server/modules/organizations/constants";
import { defineRoute } from "@teyik0/furin";

import { agentRequestIn } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { localized } from "../../../lib/links";
import { m } from "../../../paraglide/messages";
import { OpenStore } from "./components/open-store";
import { COUNTRY_CURRENCIES } from "./constants";

export const route = defineRoute("/(login)/welcome/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, headers, redirect, request }) => {
    const fetchOptions = { headers: { cookie: headers.cookie ?? "" } };
    const [{ data: session }, { data: organizations }, { data: accounts }] =
      await Promise.all([
        authClient.getSession({
          query: { disableCookieCache: true },
          fetchOptions,
        }),
        authClient.organization.list({ fetchOptions }),
        authClient.listAccounts({ fetchOptions }),
      ]);
    const agent = agentRequestIn(new URL(request.url).search);
    if (!session) {
      throw redirect(localized(`/signin${agent}`));
    }
    if (organizations?.length) {
      throw redirect(localized(agent ? `/select-organization${agent}` : "/"));
    }
    const tags = (headers["accept-language"] ?? "")
      .split(",")
      .map((part) => (part.split(";")[0] ?? "").trim().split("-"));
    const country =
      headers["cf-ipcountry"] ?? tags.find(([, region]) => region)?.[1] ?? "";
    const catalogLocale =
      tags
        .map(([language]) => language?.toLowerCase())
        .find((language): language is languageCode =>
          LANGUAGE_CODES.includes(language as languageCode),
        ) ?? "en";
    return {
      askPassword:
        Boolean(
          accounts?.some(({ providerId }) => providerId === "credential"),
        ) &&
        !CONFIRMED_LOGIN_METHODS.has(
          String(cookie[LOGIN_METHOD_COOKIE]?.value ?? ""),
        ),
      currency: COUNTRY_CURRENCIES[country.toUpperCase()] ?? "EUR",
      email: session.user.email,
      catalogLocale,
    };
  })
  .head(() => ({ meta: [{ title: `${m.auth_welcome_title()} — Rechop` }] }))
  .page(({ askPassword, catalogLocale, currency, email }) => (
    <OpenStore
      askPassword={askPassword}
      defaults={{ currency, locale: catalogLocale }}
      email={email}
    />
  ));
