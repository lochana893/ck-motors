import { forwardRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import clsx from "clsx";

const control =
  "rounded-md border border-line bg-card px-3 text-sm text-ink placeholder:text-subtle transition-colors focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none disabled:bg-card-2 disabled:text-muted";
/** Full width unless the caller sets its own width. */
const width = (className?: string) => (/(^|\s)(w-|flex-1|min-w-)/.test(className ?? "") ? "" : "w-full");

export function Field({ label, error, hint, children, className, required }: {
  label?: string; error?: string | null; hint?: string; children: ReactNode; className?: string; required?: boolean;
}) {
  return (
    <label className={clsx("flex flex-col gap-1.5", className)}>
      {label && (
        <span className="text-xs font-medium text-muted">
          {label}
          {required && <span className="ml-0.5 text-brand">*</span>}
        </span>
      )}
      {children}
      {error ? <span className="text-xs text-bad">{error}</span> : hint ? <span className="text-xs text-subtle">{hint}</span> : null}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input(
  { className, invalid, ...rest }, ref,
) {
  return <input ref={ref} className={clsx(control, width(className), "h-9", invalid && "border-bad", className)} {...rest} />;
});

export const MoneyInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function MoneyInput(
  { className, invalid, ...rest }, ref,
) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs text-subtle">Rs.</span>
      <input
        ref={ref}
        inputMode="decimal"
        type="number"
        step="0.01"
        min="0"
        className={clsx(control, "w-full tabular h-9 pl-9 text-right", invalid && "border-bad", className)}
        {...rest}
      />
    </div>
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(function Select(
  { className, invalid, children, ...rest }, ref,
) {
  return (
    <select ref={ref} className={clsx(control, width(className), "h-9 pr-8", invalid && "border-bad", className)} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea(
  { className, invalid, rows = 3, ...rest }, ref,
) {
  return <textarea ref={ref} rows={rows} className={clsx(control, width(className), "py-2", invalid && "border-bad", className)} {...rest} />;
});

export function Checkbox({ label, checked, onChange, disabled, hint }: {
  label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string;
}) {
  return (
    <label className={clsx("flex cursor-pointer items-start gap-2.5 text-sm", disabled && "cursor-not-allowed opacity-60")}>
      <input
        type="checkbox"
        className="mt-0.5 size-4 rounded border-line accent-brand"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="text-ink">{label}</span>
        {hint && <span className="block text-xs text-subtle">{hint}</span>}
      </span>
    </label>
  );
}

/** Password field with a show / hide button, so people can check what they typed. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { invalid?: boolean }>(function PasswordInput(
  { className, ...rest },
  ref,
) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input ref={ref} type={show ? "text" : "password"} className={(className ?? "") + " pr-10"} {...rest} />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-subtle hover:text-ink"
        aria-label={show ? "Hide password" : "Show password"}
        title={show ? "Hide password" : "Show password"}
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
});
