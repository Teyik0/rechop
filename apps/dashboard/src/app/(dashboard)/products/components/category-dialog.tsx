import * as CategoryModel from "@spice-world/server/modules/categories/model";
import {
  localeEntries,
  localized,
  uniquePerLocale,
} from "@spice-world/server/modules/locales/model";
import { resolveCategory } from "@spice-world/server/modules/locales/resolve";
import {
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
  nameLowerPattern,
  nameLowerPatternWithNumber,
} from "@spice-world/server/modules/shared";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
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
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@spice-world/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@spice-world/ui/components/form";
import { Input } from "@spice-world/ui/components/input";
import { Spinner } from "@spice-world/ui/components/spinner";
import { standardSchema } from "@spice-world/ui/lib/schema";
import { t } from "elysia";
import { ImageIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { Dispatch, ReactElement, SetStateAction } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { label as capitalized } from "../../../../lib/format";
import type { Texts } from "../../../../lib/locales";
import {
  languageName,
  LanguageSwitch,
  nameEdits,
  useLocales,
  useShownLanguage,
} from "../../../../lib/locales";
import { useObjectUrl } from "./product-images";

type Category = CategoryModel.categoryResult;
type Listed = CategoryModel.publicCategoryResult;
type Names = Texts<string>;

const draftBody = (file: typeof CategoryModel.postBody.properties.file) =>
  t.Object({
    name: localized(nameLowerPattern),
    file,
    attributes: t.Refine(
      t.Array(
        t.Object({
          name: localized(nameLowerPattern),
          values: t.Refine(
            t.Array(localized(nameLowerPatternWithNumber), {
              minItems: 1,
              maxItems: MAX_ATTRIBUTE_VALUES,
            }),
            (values: Names[]) =>
              uniquePerLocale(
                values.map((value) =>
                  localeEntries(value).map(([locale, name]) => ({
                    locale,
                    name,
                  })),
                ),
              ),
            () => "Attribute values must be unique in each language",
          ),
        }),
        { maxItems: MAX_ATTRIBUTES },
      ),
      (attributes: { name: Names }[]) =>
        uniquePerLocale(
          attributes.map(({ name }) =>
            localeEntries(name).map(([locale, text]) => ({
              locale,
              name: text,
            })),
          ),
        ),
      CategoryModel.uniqueAttributeNamesMessage,
    ),
  });

interface Draft {
  id?: string;
  key: string;
  name: Names;
  valueIds: (string | undefined)[];
  values: Names[];
}
const valueSchema = standardSchema(nameLowerPatternWithNumber)["~standard"];

const emptyAttribute = (name: Names): Draft => ({
  key: crypto.randomUUID(),
  name,
  values: [],
  valueIds: [],
});
const ROW =
  "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2rem] items-start gap-2";

function attributeOperations(
  saved: Category["attributes"],
  drafts: Draft[],
): CategoryModel.attributeOperations | undefined {
  const create = drafts.flatMap(({ id, name, values }) =>
    id
      ? []
      : [
          {
            translations: localeEntries(name).map(([locale, text]) => ({
              locale,
              name: text,
            })),
            values: values.map((value) => ({
              translations: localeEntries(value).map(([locale, text]) => ({
                locale,
                name: text,
              })),
            })),
          },
        ],
  );
  const update = drafts.flatMap(({ id, name, values, valueIds }) => {
    const attribute = saved.find((a) => a.id === id);
    if (!attribute) {
      return [];
    }
    const added = values.flatMap((value, index) =>
      valueIds[index]
        ? []
        : [
            {
              translations: localeEntries(value).map(([locale, text]) => ({
                locale,
                name: text,
              })),
            },
          ],
    );
    const removed = attribute.values.filter((v) => !valueIds.includes(v.id));
    const edited = values.flatMap((value, index) => {
      const before = attribute.values.find((v) => v.id === valueIds[index]);
      const changes = before && nameEdits(before.value, value);
      return before && changes
        ? [{ id: before.id, translations: changes }]
        : [];
    });
    const ops = {
      ...(added.length && { create: added }),
      ...(edited.length && { update: edited }),
      ...(removed.length && { delete: removed.map((v) => v.id) }),
    };
    const renamed = nameEdits(attribute.name, name);
    return renamed || Object.keys(ops).length
      ? [
          {
            id: attribute.id,
            ...(renamed && { translations: renamed }),
            ...(Object.keys(ops).length && { values: ops }),
          },
        ]
      : [];
  });
  const kept = new Set(drafts.map(({ id }) => id));
  const remove = saved.filter(({ id }) => !kept.has(id)).map(({ id }) => id);
  const ops = {
    ...(create.length && { create }),
    ...(update.length && { update }),
    ...(remove.length && { delete: remove }),
  };
  return Object.keys(ops).length ? ops : undefined;
}

export function CategoryActions({
  category,
  onCategories,
  onSelect,
  onValues,
  savedId,
}: {
  category?: Listed;
  onCategories: Dispatch<SetStateAction<Listed[]>>;
  onSelect: (id: string) => void;
  onValues: (ids: Set<string>) => void;
  savedId: string;
}) {
  const { locale } = useLocales();
  return (
    <div className="ml-auto flex gap-1">
      {category ? (
        <CategoryDialog
          categoryId={category.id}
          onDeleted={
            category.id === savedId
              ? undefined
              : (id) => {
                  onCategories((list) => list.filter((c) => c.id !== id));
                  onSelect(savedId);
                }
          }
          onSaved={(saved) => {
            onCategories((list) =>
              list.map((c) =>
                c.id === saved.id ? resolveCategory(saved, locale) : c,
              ),
            );
            onValues(
              new Set(
                saved.attributes.flatMap(({ values }) =>
                  values.map(({ id }) => id),
                ),
              ),
            );
          }}
          trigger={
            <Button size="xs" type="button" variant="ghost">
              <PencilIcon data-icon="inline-start" />
              Edit
            </Button>
          }
        />
      ) : null}
      <CategoryDialog
        onSaved={(created) => {
          onCategories((list) => [...list, resolveCategory(created, locale)]);
          onSelect(created.id);
        }}
        trigger={
          <Button size="xs" type="button" variant="ghost">
            <PlusIcon data-icon="inline-start" />
            New
          </Button>
        }
      />
    </div>
  );
}

export function CategoryAttributes({
  category,
}: {
  category: Pick<Listed, "attributes">;
}) {
  return (
    <ul aria-label="Attributes" className="flex flex-wrap gap-1.5">
      {category.attributes.map(({ id, name, values }) => (
        <li key={id}>
          <Badge
            title={values.map(({ value }) => value).join(", ")}
            variant="secondary"
          >
            {capitalized(name)}
            <span className="text-muted-foreground tabular-nums">
              {values.length}
            </span>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function CategoryDialog({
  categoryId,
  onDeleted,
  onSaved,
  trigger,
}: {
  categoryId?: string;
  onDeleted?: (id: string) => void;
  onSaved: (category: Category) => void;
  trigger: ReactElement;
}) {
  const { locale } = useLocales();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>();
  const opening = useRef<object>(undefined);
  const loading = categoryId !== undefined && category?.id !== categoryId;
  return (
    <Dialog
      onOpenChange={async (next) => {
        const current = {};
        opening.current = current;
        setOpen(next);
        if (!(next && categoryId)) {
          return;
        }
        setCategory(undefined);
        const { data, error } = await api
          .categories({ id: categoryId })
          .get({ query: { locale } });
        if (current !== opening.current) {
          return;
        }
        if (error) {
          toastProblem(error.value);
          setOpen(false);
          return;
        }
        setCategory(CategoryModel.adminCategory(data));
      }}
      open={open}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {loading ? (
          <div className="flex min-h-40 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <CategoryForm
            category={categoryId ? category : undefined}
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
        )}
      </DialogContent>
    </Dialog>
  );
}

function CategoryForm({
  category,
  onDeleted,
  onSaved,
}: {
  category?: Category;
  onDeleted?: (id: string) => void;
  onSaved: (category: Category) => void;
}) {
  const { draftOf, inDefault, locale, locales, withText } = useLocales();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const form = useAppForm({
    defaultValues: {
      name: draftOf("", category?.name),
      file: undefined as File | undefined,
      attributes: category
        ? category.attributes.map(({ id, name, values }): Draft => ({
            id,
            key: id,
            name: draftOf("", name),
            values: values.map(({ value }) => draftOf("", value)),
            valueIds: values.map((value) => value.id),
          }))
        : [emptyAttribute(draftOf(""))],
    },
    validators: {
      onSubmit: category
        ? standardSchema(
            draftBody(t.Optional(CategoryModel.postBody.properties.file)),
          )
        : standardSchema(draftBody(CategoryModel.postBody.properties.file)),
    },
    onSubmitInvalid: showFirstError,
    onSubmit: async ({ value: { attributes, file, name } }) => {
      if (!category) {
        const { data, error } = await api.categories.post({
          translations: localeEntries(name).map(([code, text]) => ({
            locale: code,
            name: text,
          })),
          file: file as File,
          ...(attributes.length && {
            attributes: attributes.map((attribute) => ({
              translations: localeEntries(attribute.name).map(
                ([code, text]) => ({ locale: code, name: text }),
              ),
              values: attribute.values.map((value) => ({
                translations: localeEntries(value).map(([code, text]) => ({
                  locale: code,
                  name: text,
                })),
              })),
            })),
          }),
        });
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success("Category created.");
        onSaved(data);
        return;
      }
      const operations = attributeOperations(category.attributes, attributes);
      const renamed = nameEdits(category.name, name);
      if (!(renamed || file || operations)) {
        onSaved(category);
        return;
      }
      const { data, error } = await api.categories({ id: category.id }).patch({
        ...(renamed && { translations: renamed }),
        ...(file && { file }),
        ...(operations && { attributes: operations }),
      });
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success("Category saved.");
      onSaved(data);
    },
  });

  return (
    <form action={submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle className="first-letter:uppercase">
          {category ? inDefault(category.name) : "New Category"}
        </DialogTitle>
        <DialogDescription>
          Its attributes give the product's variants their values.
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
      <FieldGroup>
        {locales.map((language) => (
          <div
            hidden={language.code !== shown}
            key={language.code}
            lang={language.code}
          >
            <form.AppField name={`name.${language.code}`}>
              {(field) => (
                <field.TextField
                  autoComplete="off"
                  label="Name"
                  onChange={(e) =>
                    form.setFieldValue("name", (texts) =>
                      withText(
                        texts,
                        language.code,
                        e.target.value.toLowerCase(),
                      ),
                    )
                  }
                  placeholder={
                    language.code === locale
                      ? "ground spices…"
                      : form.getFieldValue("name")[locale]
                  }
                  spellCheck={false}
                  value={field.state.value ?? ""}
                />
              )}
            </form.AppField>
          </div>
        ))}
        <form.Field name="file">
          {(field) => (
            <CategoryImage
              errors={field.state.meta.isTouched ? field.state.meta.errors : []}
              file={field.state.value}
              onChange={field.handleChange}
              url={category?.image.urlMedium}
            />
          )}
        </form.Field>
        <form.Field mode="array" name="attributes">
          {(list) => (
            <fieldset
              aria-labelledby="category-attributes"
              className="grid gap-2"
            >
              <AttributesHeader
                count={list.state.value.length}
                onAdd={() => list.pushValue(emptyAttribute(draftOf("")))}
              />
              {list.state.value.map((attribute, index) => (
                <div className={ROW} key={attribute.key}>
                  <div className="grid gap-2">
                    {locales.map((language) => (
                      <form.Field
                        key={language.code}
                        name={`attributes[${index}].name.${language.code}`}
                      >
                        {(field) => (
                          <TextCell
                            errors={field.state.meta.errors}
                            hidden={language.code !== shown}
                            id={field.name}
                            invalid={
                              field.state.meta.isTouched &&
                              !field.state.meta.isValid
                            }
                            label={`Attribute ${index + 1} name in ${languageName(language.code)}`}
                            lang={language.code}
                            onBlur={field.handleBlur}
                            onChange={(text) =>
                              form.setFieldValue(
                                `attributes[${index}].name`,
                                (texts) => withText(texts, language.code, text),
                              )
                            }
                            placeholder={
                              language.code === locale
                                ? "weight…"
                                : (attribute.name[locale] ?? "")
                            }
                            value={field.state.value ?? ""}
                          />
                        )}
                      </form.Field>
                    ))}
                  </div>
                  <form.Field name={`attributes[${index}].values`}>
                    {(field) => {
                      const invalid =
                        field.state.meta.isTouched && !field.state.meta.isValid;
                      const ids = attribute.valueIds;
                      return (
                        <Field data-invalid={invalid}>
                          <ValuesCombobox
                            hidden={shown !== locale}
                            id={field.name}
                            invalid={invalid}
                            label={`Attribute ${index + 1} values`}
                            onChange={(texts) => {
                              const kept = texts.map((text) =>
                                field.state.value.findIndex(
                                  (value) => value[locale] === text,
                                ),
                              );
                              form.setFieldValue(
                                `attributes[${index}].valueIds`,
                                kept.map((at) => ids[at]),
                              );
                              field.handleChange(
                                texts.map(
                                  (text, at) =>
                                    field.state.value[kept[at] ?? -1] ?? {
                                      ...draftOf(""),
                                      [locale]: text,
                                    },
                                ),
                              );
                            }}
                            value={field.state.value.map(
                              (value) => value[locale] ?? "",
                            )}
                          />
                          {invalid && shown === locale ? (
                            <FieldError errors={field.state.meta.errors} />
                          ) : null}
                          {locales
                            .filter(({ code }) => code !== locale)
                            .map((language) => (
                              <ul
                                aria-label={`Attribute ${index + 1} values in ${languageName(language.code)}`}
                                className="grid gap-1.5"
                                hidden={language.code !== shown}
                                key={language.code}
                              >
                                {field.state.value.length ? null : (
                                  <li className="text-muted-foreground py-1.5 text-sm">
                                    Add values in {languageName(locale)}.
                                  </li>
                                )}
                                {field.state.value.map((value, at) => (
                                  <li key={ids[at] ?? value[locale]}>
                                    <form.Field
                                      name={`attributes[${index}].values[${at}].${language.code}`}
                                    >
                                      {(cell) => (
                                        <TextCell
                                          errors={cell.state.meta.errors}
                                          id={cell.name}
                                          invalid={
                                            cell.state.meta.isTouched &&
                                            !cell.state.meta.isValid
                                          }
                                          label={`${value[locale]} in ${languageName(language.code)}`}
                                          lang={language.code}
                                          onBlur={cell.handleBlur}
                                          onChange={(text) =>
                                            form.setFieldValue(
                                              `attributes[${index}].values[${at}]`,
                                              (texts) =>
                                                withText(
                                                  texts,
                                                  language.code,
                                                  text,
                                                ),
                                            )
                                          }
                                          prefix={value[locale]}
                                          value={cell.state.value ?? ""}
                                        />
                                      )}
                                    </form.Field>
                                  </li>
                                ))}
                              </ul>
                            ))}
                        </Field>
                      );
                    }}
                  </form.Field>
                  <Button
                    aria-label={`Remove attribute ${index + 1}`}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => list.removeValue(index)}
                    size="icon"
                    title="Remove"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              ))}
              <FieldError errors={list.state.meta.errors} />
            </fieldset>
          )}
        </form.Field>
      </FieldGroup>

      <DialogFooter>
        {category && onDeleted ? (
          <DeleteCategory category={category} onDeleted={onDeleted} />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          Cancel
        </DialogClose>
        <SubmitButton>
          {category ? "Save Category" : "Create Category"}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

function AttributesHeader({
  count,
  onAdd,
}: {
  count: number;
  onAdd: () => void;
}) {
  return (
    <>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium" id="category-attributes">
          Attributes
        </span>
        <Button onClick={onAdd} size="sm" type="button" variant="outline">
          <PlusIcon data-icon="inline-start" />
          Add Attribute
        </Button>
      </div>
      {count ? (
        <div
          aria-hidden="true"
          className={`${ROW} text-muted-foreground text-xs`}
        >
          <span>Name</span>
          <span>Values</span>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          None: products of this category have a single variant.
        </p>
      )}
    </>
  );
}

function DeleteCategory({
  category,
  onDeleted,
}: {
  category: Category;
  onDeleted: (id: string) => void;
}) {
  const { inDefault } = useLocales();
  return (
    <ConfirmDelete
      className="sm:mr-auto"
      description="Its attributes and values are deleted with it. This cannot be undone."
      kind="Category"
      name={inDefault(category.name)}
      onConfirm={async () => {
        const { error } = await api.categories({ id: category.id }).delete();
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success("Category deleted.");
        onDeleted(category.id);
      }}
    />
  );
}

function TextCell({
  errors,
  hidden,
  id,
  invalid,
  label,
  lang,
  onBlur,
  onChange,
  placeholder,
  prefix,
  value,
}: {
  errors: ({ message?: string } | undefined)[];
  hidden?: boolean;
  id: string;
  invalid: boolean;
  label: string;
  lang: string;
  onBlur: () => void;
  onChange: (text: string) => void;
  placeholder?: string;
  prefix?: string;
  value: string;
}) {
  return (
    <Field data-invalid={invalid} hidden={hidden}>
      <div className="flex items-center gap-2">
        {prefix ? (
          <span
            aria-hidden="true"
            className="text-muted-foreground w-16 shrink-0 truncate text-xs"
          >
            {prefix}
          </span>
        ) : null}
        <Input
          aria-invalid={invalid}
          aria-label={label}
          autoComplete="off"
          id={id}
          lang={lang}
          onBlur={onBlur}
          onChange={(e) => onChange(e.target.value.toLowerCase())}
          placeholder={placeholder}
          spellCheck={false}
          value={value}
        />
      </div>
      {invalid ? <FieldError errors={errors} /> : null}
    </Field>
  );
}

function CategoryImage({
  errors,
  file,
  onChange,
  url,
}: {
  errors: ({ message?: string } | undefined)[];
  file?: File;
  onChange: (file: File) => void;
  url?: string;
}) {
  const src = useObjectUrl(file) ?? url;
  const invalid = errors.length > 0;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor="file">Image</FieldLabel>
      <label className="group border-input bg-muted/30 text-muted-foreground hover:bg-accent/50 has-focus-visible:ring-ring/50 has-aria-invalid:border-destructive relative mx-auto flex aspect-square max-w-44 cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border-2 border-dashed text-center text-xs transition-colors has-focus-visible:ring-3">
        {src ? (
          <>
            <img
              alt=""
              className="absolute inset-0 size-full object-contain"
              height={176}
              src={src}
              width={176}
            />
            <span className="bg-background/85 text-foreground relative rounded-md px-2 py-1 font-medium opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100">
              Replace image
            </span>
          </>
        ) : (
          <>
            <span className="bg-background mb-1 flex size-10 items-center justify-center rounded-full border">
              <ImageIcon aria-hidden="true" className="size-4" />
            </span>
            <span className="text-foreground text-sm font-medium">
              Drop an image here
            </span>
            or click to browse, up to 7 MB
          </>
        )}
        <input
          accept="image/*"
          aria-invalid={invalid}
          className="absolute inset-0 cursor-pointer opacity-0"
          id="file"
          onChange={(e) => {
            const [picked] = e.target.files ?? [];
            if (picked) {
              onChange(picked);
            }
            e.target.value = "";
          }}
          type="file"
        />
      </label>
      <FieldError
        errors={
          file
            ? errors
            : errors.map(() => ({ message: "An image is required." }))
        }
      />
    </Field>
  );
}

function ValuesCombobox({
  hidden,
  id,
  invalid,
  label,
  onChange,
  value,
}: {
  hidden: boolean;
  id: string;
  invalid: boolean;
  label: string;
  onChange: (values: string[]) => void;
  value: string[];
}) {
  const anchor = useComboboxAnchor();
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const check = typed ? valueSchema.validate(typed) : undefined;
  const problem =
    check && "issues" in check ? check.issues?.[0]?.message : undefined;
  const items =
    typed && !problem && !value.includes(typed) ? [typed, ...value] : value;
  return (
    <Combobox
      autoHighlight
      inputValue={query}
      items={items}
      multiple
      onInputValueChange={(next) => setQuery(next.toLowerCase())}
      onValueChange={(next: string[]) => {
        onChange(next);
        setQuery("");
      }}
      value={value}
    >
      <ComboboxChips hidden={hidden} ref={anchor}>
        {value.map((item) => (
          <ComboboxChip key={item}>{item}</ComboboxChip>
        ))}
        <ComboboxChipsInput
          aria-invalid={invalid}
          aria-label={label}
          id={id}
          placeholder={value.length ? "" : "100g, 250g…"}
          spellCheck={false}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty
          className={problem ? "text-destructive px-3" : undefined}
        >
          {problem ?? "Type a value to add it."}
        </ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              {value.includes(item) ? item : `Create "${item}"`}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
