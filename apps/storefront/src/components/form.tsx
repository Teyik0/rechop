import { createFormHook, createFormHookContexts } from "@tanstack/react-form";
import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { useFormStatus } from "react-dom";

import { solid } from "../lib/styles";
import { Input } from "./ui/input";

const { fieldContext, formContext, useFieldContext } = createFormHookContexts();

export function FormField({
  children,
  className = "",
  errors,
  htmlFor,
  invalid,
  label,
}: {
  children: ReactNode;
  className?: string;
  errors: ({ message?: string } | undefined)[];
  htmlFor: string;
  invalid: boolean;
  label: ReactNode;
}) {
  const [error] = errors;
  return (
    <div className={`grid content-start gap-1.5 ${className}`}>
      <label className="text-label uppercase" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {invalid && error?.message ? (
        <p className="text-ember text-[13px]">{error.message}</p>
      ) : null}
    </div>
  );
}

function TextField({
  className,
  label,
  ...props
}: ComponentProps<typeof Input> & { label: ReactNode }) {
  const field = useFieldContext<string>();
  const id = useId();
  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
  return (
    <FormField
      className={className}
      errors={field.state.meta.errors}
      htmlFor={id}
      invalid={invalid}
      label={label}
    >
      <Input
        aria-invalid={invalid}
        id={id}
        name={field.name}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        value={field.state.value}
        {...props}
      />
    </FormField>
  );
}

function CheckboxField({ label }: { label: ReactNode }) {
  const field = useFieldContext<boolean>();
  const id = useId();
  const [error] = field.state.meta.errors;
  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
  return (
    <div className="grid gap-1.5">
      <label className="flex items-start gap-2.5" htmlFor={id}>
        <input
          aria-describedby={invalid ? `${id}-error` : undefined}
          aria-invalid={invalid}
          checked={field.state.value}
          className="accent-ink mt-1 size-4 shrink-0"
          id={id}
          name={field.name}
          onBlur={field.handleBlur}
          onChange={(event) => field.handleChange(event.target.checked)}
          type="checkbox"
        />
        <span>{label}</span>
      </label>
      {invalid && error?.message ? (
        <p className="text-ember text-[13px]" id={`${id}-error`}>
          {error.message}
        </p>
      ) : null}
    </div>
  );
}

export function SubmitButton({
  children,
  disabled,
  ...props
}: ComponentProps<"button">) {
  const { pending } = useFormStatus();
  return (
    <button
      className={`${solid} min-h-12 w-full gap-2`}
      disabled={pending || disabled}
      type="submit"
      {...props}
    >
      {children}
    </button>
  );
}

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { CheckboxField, TextField },
  formComponents: {},
});
