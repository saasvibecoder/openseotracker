import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <svg
        className="h-4 w-4 animate-spin text-primary"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          strokeWidth="4"
          className="opacity-25"
        />
        <path
          d="M22 12a10 10 0 0 1-10 10"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: { label: string; href?: string; disabled?: boolean };
}) {
  return (
    <Card className="border-dashed p-10 text-center">
      <h2 className="font-semibold text-foreground">{title}</h2>
      {description && (
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{description}</p>
      )}
      {action &&
        (action.href ? (
          <a
            href={action.href}
            className="mt-6 inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {action.label}
          </a>
        ) : (
          <Button
            disabled={action.disabled ?? true}
            title={action.disabled ? 'Coming in a later phase' : undefined}
            variant="secondary"
            className={cn(action.disabled && 'cursor-not-allowed')}
          >
            {action.label}
          </Button>
        ))}
    </Card>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-center"
      role="alert"
    >
      <h2 className="font-semibold text-destructive">{title}</h2>
      {message && <p className="mt-1 text-sm text-destructive/90">{message}</p>}
      {onRetry && (
        <Button
          variant="outline"
          onClick={onRetry}
          className="mt-4 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          Try again
        </Button>
      )}
    </div>
  );
}
