import * as CollectionModel from "@spice-world/server/modules/collections/model";
import { Button } from "@spice-world/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@spice-world/ui/components/combobox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@spice-world/ui/components/dialog";
import { FieldGroup } from "@spice-world/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@spice-world/ui/components/form";
import { standardSchema } from "@spice-world/ui/lib/schema";
import { t } from "elysia";
import { PencilIcon, XIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  LanguageSwitch,
  textChanges,
  useLocales,
  useShownLanguage,
} from "../../../../lib/locales";

type Collection = CollectionModel.collectionResult;

const useCollectionText = () => {
  const { locale } = useLocales();
  return (collection: Collection) =>
    collection.translations[locale] ?? { handle: "", name: "" };
};

const collectionBody = t.Omit(CollectionModel.postBody, ["productIds"]);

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
  const { draftOf, locale, locales, withText } = useLocales();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const textOf = useCollectionText();
  const form = useAppForm({
    defaultValues: {
      translations: draftOf({ handle: "", name: "" }, collection?.translations),
    },
    validators: { onSubmit: standardSchema(collectionBody) },
    onSubmitInvalid: showFirstError,
    onSubmit: async ({ value }) => {
      if (!collection) {
        const { data, error } = await api.collections.post(value);
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success("Collection created.");
        onSaved(data);
        return;
      }
      const translations = textChanges(
        collection.translations,
        value.translations,
      );
      if (!translations) {
        onSaved(collection);
        return;
      }
      const { data, error } = await api
        .collections({ id: collection.id })
        .patch(
          { translations },
          { headers: { "x-version": collection.version } },
        );
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success("Collection saved.");
      onSaved(data);
    },
  });

  return (
    <form action={submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>
          {collection ? textOf(collection).name : "New Collection"}
        </DialogTitle>
        <DialogDescription>
          A curated list of products, shown in the store under its handle.
        </DialogDescription>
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
          {(["name", "handle"] as const).map((key) => (
            <form.AppField
              key={key}
              name={`translations.${language.code}.${key}`}
            >
              {(field) => (
                <field.TextField
                  autoComplete="off"
                  description={
                    key === "handle"
                      ? "Lowercase letters, digits and dashes. Used in the store URL."
                      : undefined
                  }
                  label={key === "name" ? "Name" : "Handle"}
                  onChange={(e) =>
                    form.setFieldValue("translations", (texts) =>
                      withText(texts, language.code, {
                        handle: "",
                        name: "",
                        ...texts[language.code],
                        [key]: e.target.value,
                      }),
                    )
                  }
                  placeholder={
                    language.code === locale
                      ? { name: "Summer Grill…", handle: "summer-grill…" }[key]
                      : form.getFieldValue("translations")[locale]?.[key]
                  }
                  spellCheck={key === "name"}
                  value={field.state.value ?? ""}
                />
              )}
            </form.AppField>
          ))}
        </FieldGroup>
      ))}
      <DialogFooter>
        {collection && onDeleted ? (
          <ConfirmDelete
            className="sm:mr-auto"
            description="Its products stay in the store; only the list is deleted. This cannot be undone."
            kind="Collection"
            name={textOf(collection).name}
            onConfirm={async () => {
              const { error } = await api
                .collections({ id: collection.id })
                .delete();
              if (error) {
                toastProblem(error.value);
                return;
              }
              toast.success("Collection deleted.");
              onDeleted(collection.id);
            }}
          />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>
          {collection ? "Save Collection" : "Create Collection"}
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
  value,
}: {
  collections: Collection[];
  onChange: (ids: string[]) => void;
  onCollection: (collection: Collection) => void;
  onDeleted: (id: string) => void;
  value: string[];
}) {
  const textOf = useCollectionText();
  const names = new Map(
    collections.map((collection) => [collection.id, textOf(collection).name]),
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
          aria-label="Add to a collection"
          placeholder="Add to a collection…"
        />
        <ComboboxContent>
          <ComboboxEmpty>No collection found.</ComboboxEmpty>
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
        <ul aria-label="Collections" className="grid gap-1">
          {selected.map((collection) => (
            <li
              className="hover:bg-muted/50 -mx-2 flex items-center gap-1 rounded-md py-1 pr-1 pl-2"
              key={collection.id}
            >
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-medium">
                  {textOf(collection).name}
                </span>
                <span className="text-muted-foreground truncate font-mono text-xs">
                  /{textOf(collection).handle}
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
                    aria-label={`Edit ${textOf(collection).name}`}
                    size="icon-sm"
                    title="Edit"
                    type="button"
                    variant="ghost"
                  >
                    <PencilIcon />
                  </Button>
                }
              />
              <Button
                aria-label={`Remove from ${textOf(collection).name}`}
                className="text-muted-foreground hover:text-destructive"
                onClick={() =>
                  onChange(value.filter((id) => id !== collection.id))
                }
                size="icon-sm"
                title="Remove"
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
          In no collection: only found through search and its category.
        </p>
      )}
    </div>
  );
}
