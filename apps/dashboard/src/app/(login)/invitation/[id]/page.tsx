import { FieldError } from "@rechop/ui/components/field";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../../components/auth-heading";
import { api, authClient } from "../../../../lib/api";
import { INVITATION_PATH, signInFailure } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { JoinWithAccount, SwitchAccount } from "./components/join-signed-in";
import { JoinSignedOut } from "./components/join-signed-out";

export const route = defineRoute("/(login)/invitation/$id/")
  .config({
    mode: "ssr",
    params: t.Object({ id: t.String() }),
    query: t.Object({
      error: t.Optional(t.String()),
      proof: t.Optional(t.String()),
    }),
  })
  .loader(async ({ headers: { cookie }, params: { id }, query: { proof } }) => {
    if (!proof) {
      return { invitation: null, signedInAs: null };
    }
    const [{ data: invitation, error }, { data: session }] = await Promise.all([
      api.organization.invitations({ id }).get({ query: { proof } }),
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions: { headers: { cookie: cookie ?? "" } },
      }),
    ]);
    if (error && error.status !== 404 && error.status !== 422) {
      throw error;
    }
    return { invitation, signedInAs: session?.user.email ?? null };
  })
  .head(() => ({
    meta: [
      { title: `${m.auth_invitation_title()} — Rechop` },
      { name: "referrer", content: "no-referrer" },
    ],
  }))
  .page(
    ({ invitation, params: { id }, query: { error, proof }, signedInAs }) => {
      if (!(invitation && proof)) {
        return (
          <>
            <AuthHeading title={m.auth_invitation_gone()}>
              {m.auth_invitation_gone_detail()}
            </AuthHeading>
            <ToSignIn />
          </>
        );
      }
      if (new Date(invitation.expiresAt) <= new Date()) {
        return (
          <>
            <AuthHeading title={m.auth_invitation_expired()}>
              {m.auth_invitation_expired_detail({
                inviter: invitation.inviter,
              })}
            </AuthHeading>
            <ToSignIn />
          </>
        );
      }
      if (signedInAs && signedInAs !== invitation.email) {
        return (
          <SwitchAccount invitation={invitation} signedInAs={signedInAs} />
        );
      }
      return (
        <>
          <AuthHeading
            title={m.auth_invitation_heading({
              organization: invitation.organization,
            })}
          >
            {(invitation.role === "owner"
              ? m.auth_invitation_owner
              : m.auth_invitation_member)({ inviter: invitation.inviter })}
          </AuthHeading>
          {error && !signedInAs ? (
            <FieldError>{signInFailure(error)}</FieldError>
          ) : null}
          {signedInAs ? (
            <JoinWithAccount invitation={invitation} proof={proof} />
          ) : (
            <JoinSignedOut
              invitation={invitation}
              path={`${INVITATION_PATH}${id}?${new URLSearchParams({ proof })}`}
              proof={proof}
            />
          )}
        </>
      );
    },
  );

const ToSignIn = () => (
  <Link
    className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
    to="/signin"
  >
    {m.auth_invitation_sign_in()}
  </Link>
);
