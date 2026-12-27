import { MAX_STORE_SITES } from "@rechop/server/modules/stores/constants";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { Field, FieldError, FieldLabel } from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { Input } from "@rechop/ui/components/input";
import { useQuery } from "@teyik0/furin/client";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatList } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

type Store = StoreModel.storeListItem;
type Site = StoreModel.storeSite;

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//u;
const PATH = /[/?#]/u;
const FINAL_DOT = /\.$/u;

const hostOf = (typed: string) =>
  typed
    .trim()
    .toLowerCase()
    .replace(SCHEME, "")
    .split(PATH)[0]
    ?.replace(FINAL_DOT, "") ?? "";

function CopyValue({
  copyLabel,
  label,
  value,
}: {
  copyLabel: string;
  label: string;
  value: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error(m.settings_copy_failed());
    }
  };
  return (
    <div className="grid gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="bg-muted flex items-center gap-2 rounded-md px-2 py-1.5">
        <code className="min-w-0 flex-1 text-xs break-all">{value}</code>
        <Button
          aria-label={copyLabel}
          onClick={copy}
          size="icon-xs"
          title={m.settings_copy()}
          type="button"
          variant="ghost"
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </div>
    </div>
  );
}

function SiteRow({ site, store }: { site: Site; store: Store }) {
  const [verifying, startVerify] = useTransition();
  const verify = () =>
    startVerify(async () => {
      const { error } = await api
        .stores({ storeId: store.id })
        .sites({ host: site.host })
        .verify.post();
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.settings_site_verified({ host: site.host }));
    });
  const remove = async () => {
    const { error } = await api
      .stores({ storeId: store.id })
      .patch(
        { sites: { remove: [site.host] } },
        { headers: { "x-version": store.version } },
      );
    if (error) {
      toastProblem(error.value);
      return;
    }
    toast.success(m.settings_site_removed({ host: site.host }));
  };
  return (
    <li className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 text-sm font-medium break-all">
          {site.host}
        </span>
        {site.verified ? (
          <Badge variant="secondary">{m.settings_site_proven()}</Badge>
        ) : (
          <Badge variant="outline">{m.settings_site_waiting()}</Badge>
        )}
        {site.proof ? (
          <Button
            disabled={verifying}
            onClick={verify}
            size="sm"
            type="button"
            variant="outline"
          >
            {verifying ? m.settings_site_verifying() : m.settings_site_verify()}
          </Button>
        ) : null}
        <ConfirmDelete
          action={m.settings_site_delete()}
          description={m.settings_site_delete_detail({
            host: site.host,
            store: store.name,
          })}
          name={site.host}
          onConfirm={remove}
          size="sm"
          variant="ghost"
        />
      </div>
      {site.verified ? (
        <p className="text-muted-foreground text-xs text-pretty">
          Keep its TXT record: Rechop reads it again from time to time, and
          without it this site can no longer take orders or sign customers in.
        </p>
      ) : null}
      {site.proof ? (
        <div className="grid gap-2 rounded-lg border p-3">
          <p className="text-muted-foreground text-xs text-pretty">
            {m.settings_site_proof({ host: site.host })}
          </p>
          <CopyValue
            copyLabel={m.settings_site_copy_name()}
            label={m.settings_site_name()}
            value={site.proof.name}
          />
          <CopyValue
            copyLabel={m.settings_site_copy_value()}
            label={m.settings_site_value()}
            value={site.proof.value}
          />
        </div>
      ) : null}
    </li>
  );
}

function AddSite({ store }: { store: Store }) {
  const form = useAppForm({
    defaultValues: { host: "" },
    onSubmit: async ({ value, formApi }) => {
      const host = hostOf(value.host);
      const { error } = await api
        .stores({ storeId: store.id })
        .patch(
          { sites: { add: [host] } },
          { headers: { "x-version": store.version } },
        );
      if (error) {
        toastProblem(error.value);
        return;
      }
      formApi.reset();
      toast.success(m.settings_site_added({ host }));
    },
  });
  return (
    <form
      {...submitOnce(form)}
      className="flex flex-wrap items-start gap-2 border-t px-4 py-3"
      noValidate
    >
      <form.Field
        name="host"
        validators={{
          onSubmit: ({ value }) =>
            hostOf(value).includes(".") ? undefined : m.settings_site_missing(),
        }}
      >
        {(field) => {
          const invalid = !field.state.meta.isValid;
          return (
            <Field className="min-w-0 flex-1" data-invalid={invalid}>
              <FieldLabel className="sr-only" htmlFor={`site-${store.id}`}>
                {m.settings_site_domain()}
              </FieldLabel>
              <Input
                aria-invalid={invalid}
                autoComplete="off"
                id={`site-${store.id}`}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder={m.settings_site_placeholder()}
                spellCheck={false}
                value={field.state.value}
              />
              <FieldError
                errors={field.state.meta.errors.map((message) => ({
                  message,
                }))}
              />
            </Field>
          );
        }}
      </form.Field>
      <SubmitButton size="default">{m.settings_site_add()}</SubmitButton>
    </form>
  );
}

function StoreCard({ alone, store }: { alone: boolean; store: Store }) {
  return (
    <SettingsCard
      description={m.settings_sites_note({
        max: MAX_STORE_SITES,
        store: store.name,
      })}
      footer={
        store.domains.length ? (
          <span>
            {m.settings_sites_served({ hosts: formatList(store.domains) })}
          </span>
        ) : null
      }
      title={alone ? m.settings_sites_yours() : store.name}
    >
      {store.sites.length ? (
        <ul className="divide-y border-t">
          {store.sites.map((site) => (
            <SiteRow key={site.host} site={site} store={store} />
          ))}
        </ul>
      ) : null}
      {store.sites.length < MAX_STORE_SITES ? <AddSite store={store} /> : null}
    </SettingsCard>
  );
}

export function StoreSites() {
  const { data: stores = [] } = useQuery(api.stores.get.live());
  return (
    <>
      <p className="text-muted-foreground max-w-prose text-sm text-pretty">
        {m.settings_sites_intro()}
      </p>
      <div className="grid max-w-3xl gap-4">
        {stores.map((store) => (
          <StoreCard alone={stores.length === 1} key={store.id} store={store} />
        ))}
      </div>
    </>
  );
}
