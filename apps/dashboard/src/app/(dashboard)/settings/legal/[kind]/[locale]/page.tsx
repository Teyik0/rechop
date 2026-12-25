import { legalTemplate } from "@rechop/server/modules/legal-texts/templates";
import { localeCode } from "@rechop/server/modules/locales/model";
import { Button } from "@rechop/ui/components/button";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { Page } from "../../../../../../components/page";
import { api } from "../../../../../../lib/api";
import { TextEditor } from "../../components/text-editor";
import { LEGAL_TEXTS } from "../../constants";

export const route = defineRoute("/(dashboard)/settings/legal/$kind/$locale/")
  .config({
    mode: "ssr",
    params: t.Object({ kind: t.String(), locale: localeCode }),
  })
  .loader(async ({ headers: { cookie }, params: { kind: path, locale } }) => {
    const headers = { cookie };
    const edited = LEGAL_TEXTS.find((text) => text.path === path);
    if (!edited) {
      notFound();
    }
    const { kind, title } = edited;
    const [seller, list, team] = await Promise.all([
      api.seller.get({ headers }),
      api["legal-texts"].get({ headers }),
      api.organization.team.get({ headers }),
    ]);
    if (seller.error && seller.error.status !== 404) {
      throw seller.error;
    }
    if (list.error) {
      throw list.error;
    }
    if (team.error) {
      throw team.error;
    }
    const current = list.data.texts.find(
      (text) => text.kind === kind && text.locale === locale,
    );
    const published =
      current &&
      (await api["legal-texts"]({ id: current.id }).get({ headers }));
    if (published?.error) {
      throw published.error;
    }
    return {
      canManage: team.data.me.role === "owner",
      draft: seller.data && legalTemplate(kind, locale, seller.data),
      kind,
      locale,
      published: published?.data ?? null,
      title,
    };
  })
  .head(({ title }) => ({ meta: [{ title: `${title} — Rechop` }] }))
  .page(
    ({ canManage, draft, kind, locale, organization, published, title }) => (
      <Page
        parents={[
          { label: "Settings", to: "/settings" },
          { label: "Legal", to: "/settings/legal" },
        ]}
        title={title}
      >
        <div className="grid max-w-3xl gap-4">
          {draft ? null : (
            <p className="text-sm text-pretty">
              Say who sells first: the draft names your business.{" "}
              <Button
                nativeButton={false}
                render={<Link to="/settings/legal" />}
                size="sm"
                variant="outline"
              >
                Fill In Your Business
              </Button>
            </p>
          )}
          {draft || published ? (
            <TextEditor
              canManage={canManage}
              draft={draft}
              key={`${organization.id}:${kind}:${locale}:${published?.version ?? 0}`}
              kind={kind}
              locale={locale}
              published={published}
              title={title}
            />
          ) : null}
        </div>
      </Page>
    ),
  );
