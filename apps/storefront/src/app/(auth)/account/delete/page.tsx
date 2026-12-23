import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useActionState } from "react";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import { CART_CHANGE } from "../../../../lib/cart";
import { deletionFailure } from "../../../../lib/delete-account";
import { solid } from "../../../../lib/styles";
import { m } from "../../../../paraglide/messages";

export const route = defineRoute("/(auth)/account/delete/")
  .config({ mode: "ssr", query: t.Object({ token: t.Optional(t.String()) }) })
  .loader(async ({ headers, locale, query: { token = "" }, redirect }) => {
    const { data, error } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
    });
    if (error) {
      throw new Error(error.message);
    }
    if (!data) {
      const returnTo = `/${locale}/account/delete?${new URLSearchParams({ token })}`;
      throw redirect(`/${locale}/sign-in?${new URLSearchParams({ returnTo })}`);
    }
    return { email: data.user.email };
  })
  .head(() => ({
    meta: [
      { title: m.account_delete_meta_title() },
      { name: "description", content: m.account_delete_hint() },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }))
  .page(({ email, query: { token = "" } }) => (
    <DeleteAccount email={email} token={token} />
  ));

const LOST = [
  m.account_delete_loses_profile,
  m.account_delete_loses_cart,
  m.account_delete_loses_access,
] as const;

function DeleteAccount({ email, token }: { email: string; token: string }) {
  const [state, confirm, pending] = useActionState<{
    deleted?: boolean;
    error?: string;
  }>(async () => {
    const { error } = await authClient.deleteUser({ token });
    if (error) {
      return { error: deletionFailure(error) };
    }
    window.dispatchEvent(new Event(CART_CHANGE));
    return { deleted: true };
  }, {});
  return (
    <AuthPanel
      perks={LOST}
      title={
        <ParaglideMessage
          markup={{ em: ({ children }) => <em>{children}</em> }}
          message={m.account_delete_title}
        />
      }
    >
      {state.deleted ? (
        <>
          <header>
            <h2>{m.account_delete_done_title()}</h2>
            <p role="status">{m.account_delete_done_text()}</p>
          </header>
          <Link className={authLink} to="/">
            {m.account_delete_home()}
          </Link>
        </>
      ) : (
        <>
          <header>
            <h2>{m.account_delete_confirm_title()}</h2>
            <p>{m.account_delete_confirm_text({ email })}</p>
          </header>
          <p className="text-mute text-[13px]">{m.account_delete_keeps()}</p>
          {state.error && !pending ? (
            <p className="text-ember text-[13px]" role="alert">
              {state.error}
            </p>
          ) : null}
          <form action={confirm} className="grid">
            <button
              className={solid}
              disabled={pending || !token}
              type="submit"
            >
              {pending
                ? m.account_delete_pending()
                : m.account_delete_confirm()}
            </button>
          </form>
          <Link className={authLink} to="/account">
            {m.account_delete_back()}
          </Link>
        </>
      )}
    </AuthPanel>
  );
}
