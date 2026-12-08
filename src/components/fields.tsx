import type { ReactNode } from "react";
import { Field } from "@/components/ui";

export interface FieldOption {
  value: string;
  label: string;
  hint?: string;
}

export function TextField({
  label,
  name,
  defaultValue,
  placeholder,
  required = false,
  type = "text",
  hint,
  span = false,
  min,
  max,
  step,
}: {
  label: string;
  name: string;
  defaultValue?: string | number | null;
  placeholder?: string;
  required?: boolean;
  type?: string;
  hint?: ReactNode;
  span?: boolean;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <Field label={label} hint={hint} span={span}>
      <input
        type={type}
        name={name}
        defaultValue={defaultValue ?? undefined}
        placeholder={placeholder}
        required={required}
        min={min}
        max={max}
        step={step}
      />
    </Field>
  );
}

export function TextAreaField({
  label,
  name,
  defaultValue,
  placeholder,
  required = false,
  hint,
  span = true,
  rows = 4,
}: {
  label: string;
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  required?: boolean;
  hint?: ReactNode;
  span?: boolean;
  rows?: number;
}) {
  return (
    <Field label={label} hint={hint} span={span}>
      <textarea
        name={name}
        defaultValue={defaultValue ?? undefined}
        placeholder={placeholder}
        required={required}
        rows={rows}
      />
    </Field>
  );
}

export function SelectField({
  label,
  name,
  options,
  defaultValue,
  required = false,
  hint,
  span = false,
  placeholder,
}: {
  label: string;
  name: string;
  options: FieldOption[];
  defaultValue?: string | null;
  required?: boolean;
  hint?: ReactNode;
  span?: boolean;
  placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint} span={span}>
      <select name={name} defaultValue={defaultValue ?? undefined} required={required}>
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function CheckboxField({
  label,
  name,
  defaultChecked = false,
  hint,
}: {
  label: string;
  name: string;
  defaultChecked?: boolean;
  hint?: ReactNode;
}) {
  return (
    <div className="field">
      <label className="check">
        <input type="checkbox" name={name} defaultChecked={defaultChecked} />
        <span>{label}</span>
      </label>
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function CheckboxGroup({
  label,
  name,
  options,
  defaultValues = [],
  hint,
  span = true,
}: {
  label: string;
  name: string;
  options: FieldOption[];
  defaultValues?: string[];
  hint?: ReactNode;
  span?: boolean;
}) {
  return (
    <Field label={label} hint={hint} span={span}>
      <div className="checkbox-grid">
        {options.map((option) => (
          <label className="check" key={option.value}>
            <input
              type="checkbox"
              name={name}
              value={option.value}
              defaultChecked={defaultValues.includes(option.value)}
            />
            <span>
              {option.label}
              {option.hint ? <span className="faint"> — {option.hint}</span> : null}
            </span>
          </label>
        ))}
      </div>
    </Field>
  );
}

export function InlineInput({
  name,
  placeholder,
  required = false,
  defaultValue,
  type = "text",
  width,
  ariaLabel,
}: {
  name: string;
  placeholder?: string;
  required?: boolean;
  defaultValue?: string;
  type?: string;
  width?: number;
  ariaLabel?: string;
}) {
  return (
    <input
      className="text-input"
      type={type}
      name={name}
      placeholder={placeholder}
      required={required}
      defaultValue={defaultValue}
      aria-label={ariaLabel ?? placeholder ?? name}
      style={width ? { width } : undefined}
    />
  );
}

export function HiddenField({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

export function SubmitButton({
  children,
  tone = "primary",
  small = false,
  className = "",
}: {
  children: ReactNode;
  tone?: "primary" | "default" | "danger" | "ghost";
  small?: boolean;
  className?: string;
}) {
  const classes = [
    "btn",
    tone === "primary" ? "btn-primary" : "",
    tone === "danger" ? "btn-danger" : "",
    tone === "ghost" ? "btn-ghost" : "",
    small ? "btn-sm" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="submit" className={classes}>
      {children}
    </button>
  );
}
