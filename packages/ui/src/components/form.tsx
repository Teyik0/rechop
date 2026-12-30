import type { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { cn } from "@rechop/ui/lib/utils";
import type { AnyFormApi } from "@tanstack/react-form";
import {
  createFormHook,
  createFormHookContexts,
  revalidateLogic,
} from "@tanstack/react-form";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, FormEvent, ReactNode } from "react";
import { useId, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "./button";
import { Checkbox } from "./checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_ITEM,
  MENU_LABEL,
} from "./dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "./field";
import { Input } from "./input";
import { Spinner } from "./spinner";
import { Textarea } from "./textarea";

export type { AnyFormApi } from "@tanstack/react-form";
export { useSelector } from "@tanstack/react-form";

const { fieldContext, formContext, useFieldContext } = createFormHookContexts();

const isInvalid = ({
  meta,
}: {
  meta: { isTouched: boolean; isValid: boolean };
}) => meta.isTouched && !meta.isValid;

function LabeledField({
  children,
  description,
  htmlFor,
  label,
  labelEnd,
  required,
}: {
  children: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  label: ReactNode;
  labelEnd?: ReactNode;
  required?: boolean;
}) {
  const { name, state } = useFieldContext<unknown>();
  return (
    <Field data-invalid={isInvalid(state)}>
      <div className="flex items-center">
        <FieldLabel htmlFor={htmlFor ?? name} required={required}>
          {label}
        </FieldLabel>
        <span className="text-foreground contents">{labelEnd}</span>
      </div>
      {children}
      {description ? <FieldDescription>{description}</FieldDescription> : null}
      {isInvalid(state) ? <FieldError errors={state.meta.errors} /> : null}
    </Field>
  );
}

type Labels = Omit<ComponentProps<typeof LabeledField>, "children" | "htmlFor">;

function useTextControl() {
  const field = useFieldContext<string>();
  return {
    "aria-invalid": isInvalid(field.state),
    id: useId(),
    name: field.name,
    onBlur: field.handleBlur,
    onChange: (e: { target: { value: string } }) =>
      field.handleChange(e.target.value),
    value: field.state.value,
  };
}

function TextField({
  description,
  label,
  labelEnd,
  required,
  ...props
}: ComponentProps<typeof Input> & Labels) {
  const control = useTextControl();
  return (
    <LabeledField
      description={description}
      htmlFor={control.id}
      label={label}
      labelEnd={labelEnd}
      required={required}
    >
      <Input {...control} required={required} {...props} />
    </LabeledField>
  );
}

function TextareaField({
  description,
  label,
  required,
  ...props
}: ComponentProps<typeof Textarea> & Labels) {
  const control = useTextControl();
  return (
    <LabeledField
      description={description}
      htmlFor={control.id}
      label={label}
      required={required}
    >
      <Textarea {...control} required={required} {...props} />
    </LabeledField>
  );
}

export function SelectField({
  description,
  items,
  label,
  labelEnd,
  onChange,
  placeholder,
  required,
  value: shown,
}: Labels & {
  items: { label: string; value: string }[];
  onChange?: (value: string) => void;
  placeholder?: string;
  value?: string;
}) {
  const field = useFieldContext<string>();
  const selected = shown ?? field.state.value;
  const picked = items.find(({ value }) => value === selected);
  return (
    <LabeledField
      description={description}
      label={label}
      labelEnd={labelEnd}
      required={required}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-invalid={isInvalid(field.state)}
              className="w-full justify-between font-normal"
              id={field.name}
              onBlur={field.handleBlur}
              variant="outline"
            />
          }
        >
          <span className={cn("truncate", !picked && "text-muted-foreground")}>
            {picked?.label ?? placeholder}
          </span>
          <ChevronDownIcon className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-h-80">
          <DropdownMenuGroup>
            <DropdownMenuLabel className={MENU_LABEL}>
              {label}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              onValueChange={onChange ?? field.handleChange}
              value={selected}
            >
              {items.map(({ label: text, value }) => (
                <DropdownMenuRadioItem
                  className={MENU_ITEM}
                  key={value}
                  value={value}
                >
                  {text}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </LabeledField>
  );
}

function CheckboxField({
  label,
  ...props
}: CheckboxPrimitive.Root.Props & { label: ReactNode }) {
  const field = useFieldContext<boolean>();
  return (
    <Field orientation="horizontal">
      <Checkbox
        checked={field.state.value}
        id={field.name}
        name={field.name}
        onCheckedChange={(checked) => field.handleChange(checked)}
        {...props}
      />
      <FieldLabel className="font-normal" htmlFor={field.name}>
        {label}
      </FieldLabel>
    </Field>
  );
}

export const submitOnce = (form: AnyFormApi) => ({
  action: async () => {
    if (!form.state.isSubmitting) {
      await form.handleSubmit();
    }
  },
  onReset: (event: FormEvent) => event.preventDefault(),
});

export function SubmitButton({
  children,
  disabled,
  ...props
}: ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button disabled={pending || disabled} type="submit" {...props}>
      {pending ? <Spinner data-icon="inline-start" /> : null}
      {children}
    </Button>
  );
}

export function useActionResult<Values>(
  action: (values: Values) => Promise<string | undefined>,
) {
  const [result, setResult] = useState({ done: false, error: "" });
  const onSubmit = async ({ value }: { value: Values }) => {
    const error = await action(value);
    setResult({ done: !error, error: error ?? "" });
  };
  return [result, onSubmit] as const;
}

export function focusFirstError({ formApi }: { formApi: AnyFormApi }) {
  const invalid = Object.entries(formApi.state.fieldMeta).find(
    ([, meta]) => meta && !meta.isValid,
  );
  if (invalid) {
    const form = document.activeElement?.closest("form") ?? document;
    const field = form.querySelector<HTMLElement>(
      `[name="${invalid[0]}"], [id="${invalid[0]}"]`,
    );
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }
}

export const validateOnSubmitThenChange = revalidateLogic();

export const { useAppForm, withFieldGroup } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { CheckboxField, SelectField, TextareaField, TextField },
  formComponents: {},
});
