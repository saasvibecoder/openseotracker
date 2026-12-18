/**
 * Domain errors. API and consumer layers map these to consistent responses
 * (HTTP status or retry/dead-letter decisions) — services only throw these.
 */

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

export class ValidationError extends DomainError {
  constructor(
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = 'Authentication required') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = 'You do not have access to this resource') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends DomainError {
  constructor(message = 'Resource not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Thrown when a plan's hard usage limit would be exceeded. */
export class QuotaExceededError extends DomainError {
  constructor(
    message: string,
    public readonly metric: string,
    public readonly limit: number,
  ) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

/** Thrown when a billing operation requires a configured payment provider. */
export class ProviderNotConfiguredError extends DomainError {
  constructor(message = 'Payment provider is not configured') {
    super(message);
    this.name = 'ProviderNotConfiguredError';
  }
}
