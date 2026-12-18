import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv, type AppBindings } from '@/lib/env';

const strongSecret = 'a'.repeat(32);

function bindings(overrides: Partial<AppBindings> = {}): AppBindings {
  return {
    SESSION_SECRET: strongSecret,
    ENCRYPTION_KEY: strongSecret,
    DATAFORSEO_LOGIN: '',
    DATAFORSEO_PASSWORD: '',
    ...overrides,
  } as AppBindings;
}

describe('parseEnv', () => {
  it('accepts empty optional secrets as unset', () => {
    expect(() => parseEnv(bindings())).not.toThrow();
  });

  it('keeps provided optional secrets', () => {
    const parsed = parseEnv(bindings({ DATAFORSEO_LOGIN: 'login' }));
    expect(parsed.DATAFORSEO_LOGIN).toBe('login');
  });

  it('rejects missing required secrets', () => {
    expect(() => parseEnv(bindings({ SESSION_SECRET: 'short' } as Partial<AppBindings>))).toThrow(
      EnvValidationError,
    );
  });
});
