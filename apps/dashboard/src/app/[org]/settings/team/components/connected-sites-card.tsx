import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import {
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@rechop/ui/components/sheet";
import { useRouter } from "@teyik0/furin/link";
import {
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  GlobeIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useState, useTransition } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../components/chat";
import { SettingsCard } from "../../../../../components/settings-card";
import { problemLines, toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatDate, plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { scopeLabels } from "../../../account/components/apps-card";
import { siteFormTool } from "./site-chat-form";

type Site = OrganizationModel.connectedSite;
type Credentials = OrganizationModel.siteSecret;

interface Values {
  catalog: boolean;
  gallery: boolean;
  hours: boolean;
  name: string;
  redirectUri: string;
}

const blank: Values = {
  catalog: true,
  gallery: true,
  hours: false,
  name: "",
  redirectUri: "",
};

const MAX_NAME = 64;

const oneAccess = ({
  fieldApi,
  value,
}: {
  fieldApi: {
    form: { getFieldValue: (name: "gallery" | "hours") => boolean };
  };
  value: boolean;
}) =>
  value ||
  fieldApi.form.getFieldValue("gallery") ||
  fieldApi.form.getFieldValue("hours")
    ? undefined
    : { message: m.team_site_scopes_none() };

const isAddress = (value: string) => URL.canParse(value.trim());

const credentialsText = ({ clientId, clientSecret }: Credentials) =>
  `RECHOP_CLIENT_ID=${clientId}\nRECHOP_CLIENT_SECRET=${clientSecret}`;

const withoutImpliedRead = (scopes: Site["scopes"]) =>
  scopes.includes("catalog:write")
    ? scopes.filter((scope) => scope !== "catalog:read")
    : scopes;

const historyOf = ({ createdAt, createdBy, members }: Site) => {
  const date = formatDate(createdAt);
  return [
    createdBy
      ? m.team_site_created_by({ date, name: createdBy.name })
      : m.team_site_created({ date }),
    m.team_site_members(plural(members)),
  ].join(" · ");
};

export function ConnectedSitesCard({
  canManage,
  organizationName,
  sites,
}: {
  canManage: boolean;
  organizationName: string;
  sites: Site[];
}) {
  const { refresh } = useRouter();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<Credentials>();
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<{
    action: "delete" | "renew";
    site: Site;
  } | null>(null);

  const show = (credentials: Credentials) => {
    setCreated(credentials);
    setCopied(false);
  };

  const renew = (site: Site) =>
    startTransition(async () => {
      const { data, error } = await api.organization["connected-sites"]({
        id: site.id,
      }).secret.post();
      if (error) {
        toastProblem(error.value);
        return;
      }
      show(data);
      setConfirming(null);
      toast.success(m.team_site_renewed());
      await refresh();
    });

  const remove = (site: Site) =>
    startTransition(async () => {
      const { error } = await api.organization["connected-sites"]({
        id: site.id,
      }).delete();
      if (error) {
        toastProblem(error.value);
        return;
      }
      if (created?.id === site.id) {
        setCreated(undefined);
      }
      setConfirming(null);
      toast.success(m.team_site_deleted());
      await refresh();
    });

  const copy = async (credentials: Credentials) => {
    try {
      await navigator.clipboard.writeText(credentialsText(credentials));
      setCopied(true);
    } catch {
      toast.error(m.team_key_copy_failed());
    }
  };

  const confirmedName = confirming?.site.name ?? "";

  return (
    <SettingsCard
      description={[
        m.team_sites_note({ organization: organizationName }),
        canManage ? "" : m.team_sites_owner(),
      ].join(" ")}
      footer={
        canManage ? (
          <>
            <Button onClick={() => setAdding(true)} size="sm">
              <PlusIcon data-icon="inline-start" />
              {m.team_site_add()}
            </Button>
            <Sheet
              disablePointerDismissal
              modal={false}
              onOpenChange={setAdding}
              open={adding}
            >
              <SheetContent
                className="gap-0 rounded-xl border data-[side=right]:inset-y-2 data-[side=right]:right-2 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1rem)] data-[side=right]:sm:max-w-md"
                overlay={false}
              >
                <ConnectSiteForm
                  onDone={(credentials) => {
                    setAdding(false);
                    show(credentials);
                  }}
                />
              </SheetContent>
            </Sheet>
          </>
        ) : null
      }
      title={m.team_sites()}
    >
      {created ? (
        <div className="border-success/30 bg-success/5 mx-4 mb-4 grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3">
          <p className="text-sm font-medium">{m.team_site_copy_now()}</p>
          <div className="bg-background flex items-start gap-2 rounded-md border py-1 pr-1 pl-2.5">
            <pre
              className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs"
              translate="no"
            >
              {credentialsText(created)}
            </pre>
            <Button
              aria-label={copied ? m.team_site_copied() : m.team_site_copy()}
              onClick={() => copy(created)}
              size="icon-sm"
              variant="ghost"
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
          </div>
        </div>
      ) : null}
      {sites.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          {m.team_sites_none()}
        </p>
      ) : (
        <ul className="divide-y border-t">
          {sites.map((site) => (
            <li className="flex items-center gap-3 px-4 py-3" key={site.id}>
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <GlobeIcon aria-hidden="true" className="size-4" />
              </span>
              <div className="grid min-w-0 flex-1 gap-1 text-sm">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="truncate">{site.name}</span>
                  <span
                    className="text-muted-foreground truncate font-mono text-[0.65rem] font-normal"
                    translate="no"
                  >
                    {site.redirectUri}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {withoutImpliedRead(site.scopes).map((scope) => (
                    <Badge key={scope} variant="secondary">
                      {scopeLabels[scope]?.() ?? scope}
                    </Badge>
                  ))}
                  <span
                    className="text-muted-foreground text-xs"
                    suppressHydrationWarning
                  >
                    {historyOf(site)}
                  </span>
                </span>
              </div>
              {canManage ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        aria-label={m.team_site_actions({ name: site.name })}
                        disabled={pending}
                        size="icon-sm"
                        variant="ghost"
                      />
                    }
                  >
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-32">
                    <DropdownMenuItem
                      onClick={() => setConfirming({ action: "renew", site })}
                    >
                      <RefreshCwIcon />
                      {m.team_site_renew()}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => setConfirming({ action: "delete", site })}
                      variant="destructive"
                    >
                      <Trash2Icon />
                      {m.team_site_delete_action()}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <AlertDialog
        onOpenChange={(open) => (open ? null : setConfirming(null))}
        open={confirming !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming?.action === "renew"
                ? m.team_site_renew_title({ name: confirmedName })
                : m.common_delete_title({ name: confirmedName })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming?.action === "renew"
                ? m.team_site_renew_detail()
                : m.team_site_delete_detail()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() =>
                confirming?.action === "renew"
                  ? renew(confirming.site)
                  : confirming && remove(confirming.site)
              }
              variant="destructive"
            >
              {confirming?.action === "renew"
                ? m.team_site_renew()
                : m.team_site_delete_action()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}

function ConnectSiteForm({
  onDone,
}: {
  onDone: (credentials: Credentials) => void;
}) {
  const { refresh } = useRouter();
  const [{ error }, onSubmit] = useActionResult(
    async ({ catalog, gallery, hours, name, redirectUri }: Values) => {
      const { data, error: failure } = await api.organization[
        "connected-sites"
      ].post({
        name: name.trim(),
        redirectUri: redirectUri.trim(),
        scopes: [
          ...(catalog ? (["catalog:write"] as const) : []),
          ...(gallery ? (["gallery:write"] as const) : []),
          ...(hours ? (["hours:write"] as const) : []),
        ],
      });
      if (failure) {
        return problemLines(failure.value).join("\n");
      }
      onDone(data);
      await refresh();
    },
  );
  const form = useAppForm({
    defaultValues: blank,
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });
  const recap = useCallback(() => form.state.values, [form]);
  const aiFilled = useChatForm(form, { ...siteFormTool, recap });

  return (
    <form
      {...submitOnce(form)}
      className="flex min-h-0 flex-1 flex-col"
      noValidate
    >
      <SheetHeader className="border-b pr-12">
        <SheetTitle>{m.team_site_add()}</SheetTitle>
        <SheetDescription>{m.team_site_add_detail()}</SheetDescription>
      </SheetHeader>
      <FieldGroup className="flex-1 overflow-y-auto overscroll-contain p-4">
        <form.AppField
          name="name"
          validators={{
            onSubmit: ({ value }) =>
              value.trim()
                ? undefined
                : { message: m.team_site_name_missing() },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="off"
              label={
                <>
                  {m.team_site_name()}
                  <AiFilled when={aiFilled.has("name")} />
                </>
              }
              maxLength={MAX_NAME}
              placeholder={m.team_site_placeholder()}
              required
            />
          )}
        </form.AppField>
        <form.AppField
          name="redirectUri"
          validators={{
            onSubmit: ({ value }) =>
              isAddress(value)
                ? undefined
                : { message: m.team_site_redirect_wrong() },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="off"
              description={m.team_site_redirect_hint()}
              label={
                <>
                  {m.team_site_redirect()}
                  <AiFilled when={aiFilled.has("redirectUri")} />
                </>
              }
              placeholder={m.team_site_redirect_placeholder()}
              required
              spellCheck={false}
              translate="no"
              type="url"
            />
          )}
        </form.AppField>
        <FieldSet>
          <FieldLegend variant="label">{m.team_site_access()}</FieldLegend>
          <form.AppField
            name="catalog"
            validators={{
              onChange: oneAccess,
              onChangeListenTo: ["gallery", "hours"],
              onSubmit: oneAccess,
            }}
          >
            {(field) => (
              <>
                <field.CheckboxField
                  label={
                    <>
                      {m.team_site_catalog()}
                      <AiFilled when={aiFilled.has("catalog")} />
                    </>
                  }
                />
                {field.state.meta.errors.length > 0 ? (
                  <FieldError errors={field.state.meta.errors} />
                ) : null}
              </>
            )}
          </form.AppField>
          <form.AppField name="gallery">
            {(field) => (
              <field.CheckboxField
                label={
                  <>
                    {m.team_site_gallery()}
                    <AiFilled when={aiFilled.has("gallery")} />
                  </>
                }
              />
            )}
          </form.AppField>
          <form.AppField name="hours">
            {(field) => (
              <field.CheckboxField
                label={
                  <>
                    {m.team_site_hours()}
                    <AiFilled when={aiFilled.has("hours")} />
                  </>
                }
              />
            )}
          </form.AppField>
        </FieldSet>
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldGroup>
      <SheetFooter className="flex-row justify-end border-t">
        <SheetClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </SheetClose>
        <SubmitButton>{m.team_site_create()}</SubmitButton>
      </SheetFooter>
    </form>
  );
}
