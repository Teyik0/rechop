import type { languageCode } from "@rechop/server/modules/locales/model";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import {
  CONFIRMED_LOGIN_METHODS,
  LOGIN_METHOD_COOKIE,
} from "@rechop/server/modules/organizations/constants";
import { defineRoute } from "@teyik0/furin";

import { AuthHeading } from "../../../components/auth-heading";
import { authClient } from "../../../lib/api";
import { OpenStore } from "./components/open-store";
import { COUNTRY_CURRENCIES } from "./constants";

export const route = defineRoute("/(login)/welcome/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, headers, redirect }) => {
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
    if (!session) {
      throw redirect("/signin");
    }
    if (organizations?.length) {
      throw redirect("/");
    }
    const tags = (headers["accept-language"] ?? "")
      .split(",")
      .map((part) => (part.split(";")[0] ?? "").trim().split("-"));
    const country =
      headers["cf-ipcountry"] ?? tags.find(([, region]) => region)?.[1] ?? "";
    const locale =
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
      locale,
    };
  })
  .head(() => ({ meta: [{ title: "Name Your Store — Rechop" }] }))
  .page(({ askPassword, currency, email, locale }) => (
    <>
      <AuthHeading title="Name your store">
        You can change the name, prices and languages later. The handle stays.
      </AuthHeading>
      <OpenStore
        askPassword={askPassword}
        defaults={{ currency, locale }}
        email={email}
      />
    </>
  ));
