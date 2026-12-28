import { Button } from "@rechop/ui/components/button";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useActionState } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { authClient } from "../../../../lib/api";
import { m } from "../../../../paraglide/messages";

export const route = defineRoute("/(login)/account/delete/")
  .config({ mode: "ssr", query: t.Object({ token: t.Optional(t.String()) }) })
  .loader(async ({ headers }) => {
    const { data } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
    });
    return { email: data?.user.email };
  })
  .head(() => ({
    meta: [
      { title: `${m.auth_delete_title()} — Rechop` },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }))
  .page(({ email, query: { token = "" } }) =>
    email ? (
      <DeleteAccount email={email} token={token} />
    ) : (
      <>
        <AuthHeading title={m.auth_delete_title()}>
          {m.auth_delete_signed_out()}
        </AuthHeading>
        <Link className={backLink} to="/signin">
          {m.auth_back_to_sign_in()}
        </Link>
      </>
    ),
  );

const REFUSALS: Record<string, () => string> = {
  ACCOUNT_IN_TEAM: m.auth_delete_in_team,
  INVALID_TOKEN: m.auth_delete_expired,
};

function DeleteAccount({ email, token }: { email: string; token: string }) {
  const [state, confirm, pending] = useActionState<{
    deleted?: boolean;
    error?: string;
  }>(async () => {
    const { error } = await authClient.deleteUser({ token });
    return error
      ? { error: (REFUSALS[error.code ?? ""] ?? m.auth_delete_failed)() }
      : { deleted: true };
  }, {});
  if (state.deleted) {
    return (
      <>
        <AuthHeading title={m.auth_delete_done_title()}>
          <span role="status">{m.auth_delete_done()}</span>
        </AuthHeading>
        <Link className={backLink} to="/signin">
          {m.auth_back_to_sign_in()}
        </Link>
      </>
    );
  }
  return (
    <>
      <AuthHeading title={m.auth_delete_title()}>
        {m.auth_delete_intro({ email })}
      </AuthHeading>
      {state.error && !pending ? (
        <p className="text-destructive text-sm" role="alert">
          {state.error}
        </p>
      ) : null}
      <form action={confirm} className="grid">
        <Button
          disabled={pending || !token}
          type="submit"
          variant="destructive"
        >
          {m.auth_delete_confirm()}
        </Button>
      </form>
      <Link className={backLink} to="/welcome">
        {m.auth_delete_back()}
      </Link>
    </>
  );
}

const backLink =
  "text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline";
