import * as CategoryModel from "@rechop/server/modules/categories/model";
import {
  localized,
  uniquePerLocale,
} from "@rechop/server/modules/locales/model";
import { resolveCategory } from "@rechop/server/modules/locales/resolve";
import { DEFAULT_TAX_RATE } from "@rechop/server/modules/products/constants";
import { taxRate } from "@rechop/server/modules/products/model";
import {
  catalogName,
  imageFile,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
} from "@rechop/server/modules/shared";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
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
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { Input } from "@rechop/ui/components/input";
import { Spinner } from "@rechop/ui/components/spinner";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { ImageIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { Dispatch, ReactElement, SetStateAction } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { TOptional } from "typebox";

import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  label as capitalized,
  languageName,
  typedName,
} from "../../../../../lib/format";
import type { Texts } from "../../../../../lib/locales";
import {
  hasEdits,
  LanguageSwitch,
  nameEdits,
  translationsOf,
  useLocales,
  useShownLanguage,
} from "../../../../../lib/locales";
import { m } from "../../../../../paraglide/messages";
import { useObjectUrl } from "./product-images";
import { rateItems, rateOf } from "./vat-rates";

type Category = CategoryModel.categoryResult;
type Listed = CategoryModel.listedCategory;
type Names = Texts<string>;

const nameText = t.With(catalogName, { error: () => m.rules_name() });

const draftBody = (file: typeof imageFile | TOptional<typeof imageFile>) =>
  t.Object({
    name: localized(nameText),
    file,
    defaultTaxRate: taxRate,
    attributes: t.Refine(
      t.Array(
        t.Object({
          name: localized(nameText),
          values: t.Refine(
            t.Array(localized(nameText), {
              minItems: 1,
              maxItems: MAX_ATTRIBUTE_VALUES,
            }),
            (values: Names[]) => uniquePerLocale(values.map(translationsOf)),
            () => m.categories_values_unique(),
          ),
        }),
        { maxItems: MAX_ATTRIBUTES },
      ),
      (attributes: { name: Names }[]) =>
        uniquePerLocale(attributes.map(({ name }) => translationsOf(name))),
      () => m.rules_attribute_names(),
    ),
  });

interface Draft {
  id?: string;
  key: string;
  name: Names;
  valueIds: (string | undefined)[];
  values: Names[];
}
const valueSchema = standardSchema(nameText)["~standard"];

const emptyAttribute = (name: Names): Draft => ({
  key: crypto.randomUUID(),
  name,
  values: [],
  valueIds: [],
});
const ROW =
  "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2rem] items-start gap-2";

function attributeEdits(saved: Category["attributes"], drafts: Draft[]) {
  const kept = drafts.flatMap((draft) => {
    const attribute = saved.find(({ id }) => id === draft.id);
    return attribute ? [{ attribute, draft }] : [];
  });
  const ids = new Set(kept.map(({ attribute }) => attribute.id));
  return {
    attributes: {
      create: drafts.flatMap(({ id, name, values }) =>
        id
          ? []
          : [
              {
                translations: translationsOf(name),
                values: values.map((value) => ({
                  translations: translationsOf(value),
                })),
              },
            ],
      ),
      update: kept
        .map(({ attribute, draft }) => ({
          id: attribute.id,
          translations: nameEdits(attribute.name, draft.name),
        }))
        .filter(({ translations }) => hasEdits(translations)),
      delete: saved.filter(({ id }) => !ids.has(id)).map(({ id }) => id),
    },
    values: {
      create: kept.flatMap(({ attribute, draft }) =>
        draft.values.flatMap((value, index) =>
          draft.valueIds[index]
            ? []
            : [
                {
                  attributeId: attribute.id,
                  translations: translationsOf(value),
                },
              ],
        ),
      ),
      update: kept.flatMap(({ attribute, draft }) =>
        attribute.values.flatMap(({ id, value }) => {
          const edited = draft.values[draft.valueIds.indexOf(id)];
          const translations = edited && nameEdits(value, edited);
          return translations && hasEdits(translations)
            ? [{ id, translations }]
            : [];
        }),
      ),
      delete: kept.flatMap(({ attribute, draft }) =>
        attribute.values
          .filter(({ id }) => !draft.valueIds.includes(id))
          .map(({ id }) => id),
      ),
    },
  } satisfies Pick<CategoryModel.patchBody, "attributes" | "values">;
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
              {m.common_edit()}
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
            {m.categories_new_short()}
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
    <ul
      aria-label={m.categories_attributes()}
      className="flex flex-wrap gap-1.5"
    >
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
      defaultTaxRate: category?.defaultTaxRate ?? DEFAULT_TAX_RATE,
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
        ? standardSchema(draftBody(t.Optional(imageFile)))
        : standardSchema(draftBody(imageFile)),
    },
    onSubmitInvalid: showFirstError,
    onSubmit: async ({ value: { attributes, defaultTaxRate, file, name } }) => {
      if (!category) {
        const { data, error } = await api.categories.post({
          translations: translationsOf(name),
          file: file as File,
          defaultTaxRate,
          ...(attributes.length && {
            attributes: attributes.map((attribute) => ({
              translations: translationsOf(attribute.name),
              values: attribute.values.map((value) => ({
                translations: translationsOf(value),
              })),
            })),
          }),
        });
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success(m.categories_created());
        onSaved(data);
        return;
      }
      const { data, error } = await api.categories({ id: category.id }).patch(
        {
          translations: nameEdits(category.name, name),
          ...(file && { file }),
          defaultTaxRate,
          ...attributeEdits(category.attributes, attributes),
        },
        { headers: { "x-version": category.version } },
      );
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.categories_saved());
      onSaved(data);
    },
  });

  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle className="first-letter:uppercase">
          {category ? inDefault(category.name) : m.categories_new()}
        </DialogTitle>
        <DialogDescription>{m.categories_hint()}</DialogDescription>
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
                  label={m.common_name()}
                  onChange={(e) =>
                    form.setFieldValue("name", (texts) =>
                      withText(texts, language.code, typedName(e.target.value)),
                    )
                  }
                  placeholder={
                    language.code === locale
                      ? m.categories_name_placeholder()
                      : form.getFieldValue("name")[locale]
                  }
                  required={language.enabled}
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
        <form.AppField name="defaultTaxRate">
          {(field) => (
            <field.SelectField
              description={m.categories_rate_hint()}
              items={rateItems()}
              label={m.categories_rate()}
              onChange={(key) =>
                field.handleChange(rateOf(key) ?? DEFAULT_TAX_RATE)
              }
              required
              value={String(field.state.value)}
            />
          )}
        </form.AppField>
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
                            label={m.categories_attribute_name({
                              number: index + 1,
                              language: languageName(language.code),
                            })}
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
                                ? m.categories_attribute_placeholder()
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
                            label={m.categories_attribute_values({
                              number: index + 1,
                            })}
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
                            <FieldError
                              errors={
                                field.state.value.length
                                  ? field.state.meta.errors
                                  : [{ message: m.categories_value_type() }]
                              }
                            />
                          ) : null}
                          {locales
                            .filter(({ code }) => code !== locale)
                            .map((language) => (
                              <ul
                                aria-label={m.categories_attribute_values_in({
                                  number: index + 1,
                                  language: languageName(language.code),
                                })}
                                className="grid gap-1.5"
                                hidden={language.code !== shown}
                                key={language.code}
                              >
                                {field.state.value.length ? null : (
                                  <li className="text-muted-foreground py-1.5 text-sm">
                                    {m.categories_values_first({
                                      language: languageName(locale),
                                    })}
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
                                          label={m.categories_value_in({
                                            value: value[locale] ?? "",
                                            language: languageName(
                                              language.code,
                                            ),
                                          })}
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
                    aria-label={m.categories_attribute_remove({
                      number: index + 1,
                    })}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => list.removeValue(index)}
                    size="icon"
                    title={m.common_remove()}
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
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton>
          {category ? m.categories_save() : m.categories_create()}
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
          {m.categories_attributes()}
        </span>
        <Button onClick={onAdd} size="sm" type="button" variant="outline">
          <PlusIcon data-icon="inline-start" />
          {m.categories_attribute_add()}
        </Button>
      </div>
      {count ? (
        <div
          aria-hidden="true"
          className={`${ROW} text-muted-foreground text-xs`}
        >
          <span>{m.common_name()}</span>
          <span>{m.categories_values()}</span>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          {m.categories_attributes_none()}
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
      action={m.categories_delete()}
      className="sm:mr-auto"
      description={m.categories_delete_hint()}
      name={inDefault(category.name)}
      onConfirm={async () => {
        const { error } = await api.categories({ id: category.id }).delete();
        if (error) {
          toastProblem(error.value);
          return;
        }
        toast.success(m.categories_deleted());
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
          onChange={(e) => onChange(typedName(e.target.value))}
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
      <FieldLabel htmlFor="file" required>
        {m.common_image()}
      </FieldLabel>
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
              {m.categories_image_replace()}
            </span>
          </>
        ) : (
          <>
            <span className="bg-background mb-1 flex size-10 items-center justify-center rounded-full border">
              <ImageIcon aria-hidden="true" className="size-4" />
            </span>
            <span className="text-foreground text-sm font-medium">
              {m.categories_image_drop()}
            </span>
            {m.categories_image_browse()}
          </>
        )}
        <input
          accept="image/jpeg,image/png,image/webp"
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
        errors={errors.map(() => ({
          message: file
            ? m.products_image_refused({ file: file.name })
            : m.categories_image_required(),
        }))}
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
      onInputValueChange={(next) => setQuery(typedName(next))}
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
          placeholder={value.length ? "" : m.categories_values_placeholder()}
          spellCheck={false}
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty
          className={problem ? "text-destructive px-3" : undefined}
        >
          {problem ?? m.categories_value_type()}
        </ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              {value.includes(item)
                ? item
                : m.categories_value_create({ value: item })}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
