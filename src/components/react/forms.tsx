import { useId, useState, type ReactNode } from 'react';

interface FormFieldProps {
  label: string;
  error?: string | null;
  hint?: string;
  children: (id: string, invalid: boolean) => ReactNode;
}

/** Accessible form field wrapper: label + control + hint/error wiring. */
export function FormField({ label, error, hint, children }: FormFieldProps) {
  const id = useId();
  const invalid = Boolean(error);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
        {label}
      </label>
      {children(id, invalid)}
      {error ? (
        <p className="mt-1 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

interface TextInputProps {
  id: string;
  invalid?: boolean;
  type?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  autoComplete?: string;
  minLength?: number;
  onChange?: (value: string) => void;
  onInput?: (value: string) => void;
}

export function TextInput({
  id,
  invalid,
  type = 'text',
  onChange,
  onInput,
  ...rest
}: TextInputProps) {
  return (
    <input
      id={id}
      type={type}
      aria-invalid={invalid || undefined}
      className={`w-full rounded-md border px-3 py-2 text-sm shadow-card focus:ring-2 focus:outline-none ${
        invalid
          ? 'border-destructive focus:border-destructive focus:ring-destructive/40'
          : 'border-input focus:border-primary focus:ring-ring/40'
      }`}
      {...rest}
      onChange={
        onChange
          ? (e) => onChange(e.currentTarget.value)
          : onInput
            ? (e) => onInput(e.currentTarget.value)
            : undefined
      }
    />
  );
}

export function SubmitButton({ pending, children }: { pending?: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full cursor-pointer rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? 'Working…' : children}
    </button>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
      {message}
    </p>
  );
}

export function useSubmit(): {
  pending: boolean;
  error: string | null;
  setError: (message: string | null) => void;
  submit: (action: () => Promise<void>) => Promise<void>;
} {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(action: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch {
      setError('Unexpected error. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return { pending, error, setError, submit };
}
