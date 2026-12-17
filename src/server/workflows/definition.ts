/**
 * Workflows conventions (see docs/BACKGROUND-JOBS.md).
 *
 * Cloudflare Workflows are reserved for long-running, multi-step orchestration
 * in later phases (e.g. full site crawls). This file establishes the shape
 * they must follow so they integrate with the same env/logging conventions:
 *
 * - Each workflow is a class extending `WorkflowEntrypoint` (from
 *   `cloudflare:workers`) declared in `src/server/workflows/`.
 * - Steps must be idempotent and named (`step.do('name', ...)`), so retries
 *   resume instead of repeating side effects.
 * - The Workflows binding is NOT declared in Phase 0: no code path uses it
 *   yet, and it would require provisioning a resource nothing exercises.
 *   The binding will be added together with the first real workflow.
 */

export interface WorkflowStepContext {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, seconds: number): Promise<void>;
}

export interface WorkflowLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}
