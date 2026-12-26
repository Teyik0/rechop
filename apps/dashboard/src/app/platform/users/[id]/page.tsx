import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { api } from "../../../../lib/api";
import { PlatformPage } from "../../components/platform-page";
import { UserActions } from "../components/user-actions";
import { SignIn, UserHeader } from "../components/user-facts";
import { Organizations } from "../components/user-organizations";

export const route = defineRoute("/platform/users/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const { data: sheet, error } = await api.platform
      .users({ id: params.id })
      .get({ headers: { cookie } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return { sheet };
  })
  .head(({ sheet: { user } }) => ({
    meta: [{ title: `${user.name || user.email} — Rechop Platform` }],
  }))
  .page(({ sheet }) => (
    <PlatformPage section="Users" sheet>
      <UserHeader blockReason={sheet.blockReason} user={sheet.user} />
      <div className="grid items-start gap-5 @3xl/main:grid-cols-2">
        <SignIn sheet={sheet} />
        <Organizations sheet={sheet} />
      </div>
      <UserActions sheet={sheet} />
    </PlatformPage>
  ));
