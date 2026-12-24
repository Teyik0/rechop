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
  hint,
  htmlFor,
  invalid,
  label,
}: {
  children: ReactNode;
  className?: string;
  errors: ({ message?: string } | undefined)[];
  hint?: ReactNode;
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
      {hint ? (
        <p className="text-mute text-[13px]" id={`${htmlFor}-hint`}>
          {hint}
        </p>
      ) : null}
      {invalid && error?.message ? (
        <p className="text-ember text-[13px]">{error.message}</p>
      ) : null}
    </div>
  );
}

function TextField({
  className,
  hint,
  label,
  ...props
}: ComponentProps<typeof Input> & { hint?: ReactNode; label: ReactNode }) {
  const field = useFieldContext<string>();
  const id = useId();
  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
  return (
    <FormField
      className={className}
      errors={field.state.meta.errors}
      hint={hint}
      htmlFor={id}
      invalid={invalid}
      label={label}
    >
      <Input
        aria-describedby={hint ? `${id}-hint` : undefined}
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
  fieldComponents: { TextField },
  formComponents: {},
});
