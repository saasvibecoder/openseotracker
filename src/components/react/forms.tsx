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
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-neutral-700">
        {label}
      </label>
      {children(id, invalid)}
      {error ? (
        <p className="mt-1 text-xs text-red-600" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-neutral-500">{hint}</p>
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
      className={`w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:ring-2 focus:outline-none ${
        invalid
          ? 'border-red-400 focus:border-red-500 focus:ring-red-500/30'
          : 'border-neutral-300 focus:border-brand-500 focus:ring-brand-500/30'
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
      className="w-full cursor-pointer rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? 'Working…' : children}
    </button>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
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
