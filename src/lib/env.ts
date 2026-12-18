import type { InferEnv, UnwrapConfig } from 'cf/config';
import { z } from 'zod';
import type cloudflareConfig from '../../cloudflare.config';

type WorkerConfig = UnwrapConfig<typeof cloudflareConfig>['worker'];

/**
 * Bindings and non-secret vars declared in cloudflare.config.ts.
 * Types are derived from the config file so drift is a compile error.
 * Secrets are declared with `bindings.secret()` in the config; their values
 * come from `.dev.vars` locally and from `cf` secrets at deploy time.
 */
export type AppBindings = InferEnv<WorkerConfig>;

/** Alias kept for worker entrypoints that receive the raw runtime env. */
export type Env = AppBindings;

const optionalSecret = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const secretsSchema = z.object({
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z.string().min(32, 'ENCRYPTION_KEY must be at least 32 characters'),
  DATAFORSEO_LOGIN: optionalSecret(z.string().min(1)),
  DATAFORSEO_PASSWORD: optionalSecret(z.string().min(1)),
  STRIPE_SECRET_KEY: optionalSecret(z.string().min(1)),
  STRIPE_WEBHOOK_SECRET: optionalSecret(z.string().min(1)),
});

export type Secrets = z.infer<typeof secretsSchema>;
export type PlanPriceIds = Record<string, { monthly?: string; yearly?: string }>;

/** The runtime env once secrets have been validated at startup. */
export type RuntimeEnv = AppBindings;

export class EnvValidationError extends Error {
  constructor(
    message: string,
    public readonly issues: string[],
  ) {
    super(message);
    this.name = 'EnvValidationError';
  }
}

/** Validates that configured secrets are present and strong enough. */
export function parseEnv(env: AppBindings): RuntimeEnv {
  const parsed = secretsSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new EnvValidationError('Invalid environment configuration', issues);
  }
  return env;
}
