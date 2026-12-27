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

function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error("Couldn’t copy. Select the value to copy it.");
    }
  };
  return (
    <div className="grid gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="bg-muted flex items-center gap-2 rounded-md px-2 py-1.5">
        <code className="min-w-0 flex-1 text-xs break-all">{value}</code>
        <Button
          aria-label={`Copy the ${label.toLowerCase()}`}
          onClick={copy}
          size="icon-xs"
          title="Copy"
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
      toast.success(`${site.host} is proven.`);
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
    toast.success(`${site.host} removed.`);
  };
  return (
    <li className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 text-sm font-medium break-all">
          {site.host}
        </span>
        {site.verified ? (
          <Badge variant="secondary">Proven</Badge>
        ) : (
          <Badge variant="outline">Waiting for DNS</Badge>
        )}
        {site.proof ? (
          <Button
            disabled={verifying}
            onClick={verify}
            size="sm"
            type="button"
            variant="outline"
          >
            {verifying ? "Verifying…" : "Verify"}
          </Button>
        ) : null}
        <ConfirmDelete
          action="Delete Domain"
          description={`${site.host} will no longer count as one of ${store.name}'s websites. You can add it again and verify it.`}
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
            Add this TXT record at the DNS host of {site.host}, then verify. A
            DNS change can take up to an hour to show.
          </p>
          <CopyValue label="Name" value={site.proof.name} />
          <CopyValue label="Value" value={site.proof.value} />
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
      toast.success(`${host} added: add its TXT record, then verify it.`);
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
            hostOf(value).includes(".")
              ? undefined
              : "Enter a domain, such as shop.example.com",
        }}
      >
        {(field) => {
          const invalid = !field.state.meta.isValid;
          return (
            <Field className="min-w-0 flex-1" data-invalid={invalid}>
              <FieldLabel className="sr-only" htmlFor={`site-${store.id}`}>
                Domain
              </FieldLabel>
              <Input
                aria-invalid={invalid}
                autoComplete="off"
                id={`site-${store.id}`}
                onChange={(event) => field.handleChange(event.target.value)}
                placeholder="shop.example.com"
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
      <SubmitButton size="default">Add Domain</SubmitButton>
    </form>
  );
}

function StoreCard({ alone, store }: { alone: boolean; store: Store }) {
  return (
    <SettingsCard
      description={`The websites where you will sell ${store.name}'s products, up to ${MAX_STORE_SITES}.`}
      footer={
        store.domains.length ? (
          <span>Served by Rechop on {formatList(store.domains)}</span>
        ) : null
      }
      title={alone ? "Your Websites" : store.name}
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
        Any website can show your products and prices. To let one sell, and take
        your customers back after they pay, prove that you hold its domain with
        a DNS record.
      </p>
      <div className="grid max-w-3xl gap-4">
        {stores.map((store) => (
          <StoreCard alone={stores.length === 1} key={store.id} store={store} />
        ))}
      </div>
    </>
  );
}
