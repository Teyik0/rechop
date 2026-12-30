import * as CollectionModel from "@rechop/server/modules/collections/model";
import { localized } from "@rechop/server/modules/locales/model";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import { FieldGroup } from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { PencilIcon, XIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  LanguageSwitch,
  nameEdits,
  translationsOf,
  useLocales,
  useShownLanguage,
} from "../../../../../lib/locales";
import { m } from "../../../../../paraglide/messages";

type Collection = CollectionModel.collectionResult;

const collectionBody = t.Object({
  handle: t.String({
    ...CollectionModel.handle,
    error: () => m.rules_collection_handle(),
  }),
  name: localized(
    t.String({
      ...CollectionModel.collectionName,
      error: () => m.rules_collection_name(),
    }),
  ),
});

export function CollectionDialog({
  collection,
  onDeleted,
  onSaved,
  trigger,
}: {
  collection?: Collection;
  onDeleted?: (id: string) => void;
  onSaved: (collection: Collection) => void;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md">
        <CollectionForm
          collection={collection}
          onDeleted={
            onDeleted &&
            ((id) => {
              setOpen(false);
              onDeleted(id);
            })
          }
          onSaved={(saved) => {
            setOpen(false);
            onSaved(saved);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function CollectionForm({
  collection,
  onDeleted,
  onSaved,
}: {
  collection?: Collection;
  onDeleted?: (id: string) => void;
  onSaved: (collection: Collection) => void;
}) {
  const { draftOf, inDefault, locale, locales, withText } = useLocales();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const form = useAppForm({
    defaultValues: {
      handle: collection?.handle ?? "",
      name: draftOf("", collection?.name),
    },
    validators: { onSubmit: standardSchema(collectionBody) },
    onSubmitInvalid: showFirstError,
    onSubmit: async ({ value }) => {
      if (!collection) {
        const { data, error } = await api.collections.post({
          handle: value.handle,
          translations: translationsOf(value.name),
        });
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success(m.collections_created());
        onSaved(data);
        return;
      }
      const { data, error } = await api
        .collections({ id: collection.id })
        .patch(
          {
            handle: value.handle,
            translations: nameEdits(collection.name, value.name),
          },
          { headers: { "x-version": collection.version } },
        );
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.collections_saved());
      onSaved(data);
    },
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>
          {collection ? inDefault(collection.name) : m.collections_new()}
        </DialogTitle>
        <DialogDescription>{m.collections_hint()}</DialogDescription>
      </DialogHeader>
      <form.Subscribe selector={(state) => state.fieldMeta}>
        {(fieldMeta) => (
          <LanguageSwitch
            fieldMeta={fieldMeta}
            onChange={setShown}
            value={shown}
          />
        )}
      </form.Subscribe>
      {locales.map((language) => (
        <FieldGroup
          hidden={language.code !== shown}
          key={language.code}
          lang={language.code}
        >
          <form.AppField name={`name.${language.code}`}>
            {(field) => (
              <field.TextField
                autoComplete="off"
                label={m.common_name()}
                onChange={(e) =>
                  form.setFieldValue("name", (texts) =>
                    withText(texts, language.code, e.target.value),
                  )
                }
                placeholder={
                  language.code === locale
                    ? m.collections_name_placeholder()
                    : form.getFieldValue("name")[locale]
                }
                required={language.enabled}
                value={field.state.value ?? ""}
              />
            )}
          </form.AppField>
        </FieldGroup>
      ))}
      <form.AppField name="handle">
        {(field) => (
          <field.TextField
            autoComplete="off"
            description={m.collections_handle_hint()}
            label={m.common_handle()}
            placeholder={m.collections_handle_placeholder()}
            required
            spellCheck={false}
          />
        )}
      </form.AppField>
      <DialogFooter>
        {collection && onDeleted ? (
          <ConfirmDelete
            action={m.collections_delete()}
            className="sm:mr-auto"
            description={m.collections_delete_hint()}
            name={inDefault(collection.name)}
            onConfirm={async () => {
              const { error } = await api
                .collections({ id: collection.id })
                .delete();
              if (error) {
                toastProblem(error.value);
                return;
              }
              toast.success(m.collections_deleted());
              onDeleted(collection.id);
            }}
          />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton>
          {collection ? m.collections_save() : m.collections_create()}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

export function ProductCollections({
  collections,
  onChange,
  onCollection,
  onDeleted,
  pack = false,
  value,
}: {
  collections: Collection[];
  onChange: (ids: string[]) => void;
  onCollection: (collection: Collection) => void;
  onDeleted: (id: string) => void;
  pack?: boolean;
  value: string[];
}) {
  const { inDefault } = useLocales();
  const names = new Map(
    collections.map((collection) => [
      collection.id,
      inDefault(collection.name),
    ]),
  );
  const selected = collections.filter(({ id }) => value.includes(id));
  return (
    <div className="grid gap-3">
      <Combobox
        items={collections.map(({ id }) => id)}
        itemToStringLabel={(id: string) => names.get(id) ?? ""}
        multiple
        onValueChange={onChange}
        value={value}
      >
        <ComboboxInput
          aria-label={m.collections_add()}
          placeholder={m.collections_add_placeholder()}
        />
        <ComboboxContent>
          <ComboboxEmpty>{m.collections_none_found()}</ComboboxEmpty>
          <ComboboxList>
            {(id: string) => (
              <ComboboxItem key={id} value={id}>
                {names.get(id)}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {selected.length ? (
        <ul aria-label={m.collections_title()} className="grid gap-1">
          {selected.map((collection) => (
            <li
              className="hover:bg-muted/50 -mx-2 flex items-center gap-1 rounded-md py-1 pr-1 pl-2"
              key={collection.id}
            >
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">
                  {inDefault(collection.name)}
                </span>
                <span className="text-muted-foreground truncate font-mono text-xs">
                  /{collection.handle}
                </span>
              </span>
              <CollectionDialog
                collection={collection}
                onDeleted={(id) => {
                  onDeleted(id);
                  onChange(value.filter((other) => other !== id));
                }}
                onSaved={onCollection}
                trigger={
                  <Button
                    aria-label={m.common_edit_name({
                      name: inDefault(collection.name),
                    })}
                    size="icon-sm"
                    title={m.common_edit()}
                    type="button"
                    variant="ghost"
                  >
                    <PencilIcon />
                  </Button>
                }
              />
              <Button
                aria-label={m.collections_remove_from({
                  name: inDefault(collection.name),
                })}
                className="text-muted-foreground hover:text-destructive"
                onClick={() =>
                  onChange(value.filter((id) => id !== collection.id))
                }
                size="icon-sm"
                title={m.common_remove()}
                type="button"
                variant="ghost"
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">
          {pack ? m.collections_none_pack() : m.collections_none_product()}
        </p>
      )}
    </div>
  );
}
