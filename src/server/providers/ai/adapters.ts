import { ProviderConcurrencyLimiter } from '../concurrency';

/**
 * Provider-independent AI interface (Phase 7, Doc/AI-INTEGRATION.md §2).
 *
 * Adapters implement `complete` for a documented chat-completion API.
 * Token usage is provider-reported; no cost is ever estimated (recorded
 * usage keeps `providerCost = null` — see §7 of the doc).
 */

export type AiProviderId = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiCompletionInput {
  system?: string;
  messages: AiMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface AiCompletionResult {
  text: string;
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number;
}

export interface AiProvider {
  readonly id: AiProviderId;
  readonly capabilities: {
    chat: boolean;
    /** Structured JSON responses are requested via a response format. */
    jsonMode: boolean;
  };
  complete(input: AiCompletionInput): Promise<AiCompletionResult>;
  /** Lightweight connectivity/credential check. */
  test(): Promise<{ ok: boolean; message: string }>;
}

export type AiErrorCode =
  | 'AI_UNAUTHORIZED'
  | 'AI_RATE_LIMITED'
  | 'AI_TIMEOUT'
  | 'AI_UNAVAILABLE'
  | 'AI_BAD_REQUEST'
  | 'AI_UNKNOWN';

export class AiProviderError extends Error {
  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly retryable: boolean = false,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

const RETRYABLE_MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 500;
const MAX_TOKENS = 4096;

export interface AiAdapterConfig {
  apiKey: string;
  baseUrl?: string | null;
  defaultModel?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxConcurrent?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-1.5-flash',
  openai_compatible: 'gpt-4o-mini',
};

export const DEFAULT_BASE_URLS: Record<AiProviderId, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai_compatible: '',
};

/** Maps an HTTP status + body to a provider error (never leaks the key). */
export function classifyAiHttp(status: number, bodyText: string): AiProviderError {
  const snippet = bodyText.slice(0, 200);
  switch (status) {
    case 401:
    case 403:
      return new AiProviderError('AI_UNAUTHORIZED', 'AI provider rejected the credentials');
    case 429:
      return new AiProviderError('AI_RATE_LIMITED', 'AI provider rate limit hit', true);
    case 400:
      return new AiProviderError('AI_BAD_REQUEST', `AI provider rejected the request: ${snippet}`);
    case 500:
    case 502:
    case 503:
    case 504:
      return new AiProviderError('AI_UNAVAILABLE', 'AI provider unavailable', true);
    default:
      return new AiProviderError('AI_UNKNOWN', `AI provider error ${status}: ${snippet}`);
  }
}

/** Shared bounded-retry execution loop (mirrors the DataForSEO adapter). */
export async function withAiRetry<T>(
  config: { now?: () => number; sleep?: (ms: number) => Promise<void> },
  limiter: ProviderConcurrencyLimiter,
  timeoutMs: number,
  attempt: () => Promise<T>,
): Promise<T> {
  const now = config.now ?? (() => Date.now());
  const sleep =
    config.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let lastError: AiProviderError = new AiProviderError('AI_UNKNOWN', 'AI call failed');
  for (let attemptNo = 1; attemptNo <= RETRYABLE_MAX_ATTEMPTS; attemptNo++) {
    await limiter.acquire();
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof AiProviderError) {
        lastError = error;
      } else if (error instanceof Error && error.name === 'TimeoutError') {
        lastError = new AiProviderError('AI_TIMEOUT', 'AI request timed out', true);
      } else if (error instanceof Error) {
        lastError = new AiProviderError(
          'AI_UNAVAILABLE',
          `Network failure: ${error.message}`,
          true,
        );
      }
      if (!lastError.retryable || attemptNo === RETRYABLE_MAX_ATTEMPTS) throw lastError;
      await sleep(BASE_DELAY_MS * 2 ** (attemptNo - 1) + Math.floor(Math.random() * 250));
      void now;
    }
  }
  throw lastError;
}

/** Extracts a JSON object from a model answer that may wrap it in prose/fences. */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced?.[1] ?? text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface UsageLike {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  input_tokens?: unknown;
  output_tokens?: unknown;
  candidatesTokenCount?: unknown;
  promptTokenCount?: unknown;
  totalTokenCount?: unknown;
}

function readTokens(usage: UsageLike | undefined | null): {
  tokensIn: number | null;
  tokensOut: number | null;
} {
  if (!usage || typeof usage !== 'object') return { tokensIn: null, tokensOut: null };
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const inTokens =
    num(usage.prompt_tokens) ?? num(usage.input_tokens) ?? num(usage.promptTokenCount);
  const outTokens =
    num(usage.completion_tokens) ??
    num(usage.output_tokens) ??
    num(usage.candidatesTokenCount) ??
    num(usage.totalTokenCount);
  return { tokensIn: inTokens, tokensOut: outTokens };
}

/** OpenAI Chat Completions (also used for `openai_compatible` endpoints). */
export class OpenAiChatProvider implements AiProvider {
  readonly id: AiProviderId;
  readonly capabilities = { chat: true, jsonMode: true };
  private readonly limiter: ProviderConcurrencyLimiter;
  private readonly timeoutMs: number;
  private readonly config: Required<
    Pick<AiAdapterConfig, 'apiKey' | 'fetchImpl' | 'now' | 'sleep'>
  > & {
    baseUrl: string;
    defaultModel: string;
  };

  constructor(id: AiProviderId, config: AiAdapterConfig) {
    this.id = id;
    this.config = {
      apiKey: config.apiKey,
      baseUrl: (config.baseUrl || DEFAULT_BASE_URLS[id]).replace(/\/+$/, ''),
      defaultModel: config.defaultModel || DEFAULT_MODELS[id],
      fetchImpl: config.fetchImpl ?? fetch,
      now: config.now ?? (() => Date.now()),
      sleep: config.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
    };
    this.limiter = new ProviderConcurrencyLimiter(config.maxConcurrent ?? 2);
    this.timeoutMs = config.timeoutMs ?? 60_000;
  }

  async complete(input: AiCompletionInput): Promise<AiCompletionResult> {
    const model = input.model || this.config.defaultModel;
    const startedAt = this.config.now();
    const result = await withAiRetry(this.config, this.limiter, this.timeoutMs, async () => {
      const response = await this.config.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          max_tokens: input.maxTokens ?? MAX_TOKENS,
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.system ? { messages: [{ role: 'system', content: input.system }] } : {}),
          messages: input.messages,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        throw classifyAiHttp(response.status, await response.text());
      }
      const json = (await response.json().catch(() => null)) as {
        choices?: { message?: { content?: unknown } }[];
        model?: unknown;
        usage?: UsageLike;
      } | null;
      const text = json?.choices?.[0]?.message?.content;
      if (typeof text !== 'string') {
        throw new AiProviderError('AI_UNKNOWN', 'AI provider returned an unexpected shape');
      }
      const tokens = readTokens(json?.usage);
      return {
        text,
        model: typeof json?.model === 'string' ? json.model : model,
        tokensIn: tokens.tokensIn,
        tokensOut: tokens.tokensOut,
        latencyMs: this.config.now() - startedAt,
      };
    });
    return result;
  }

  async test(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.complete({ messages: [{ role: 'user', content: 'ping' }], maxTokens: 8 });
      return { ok: true, message: 'Provider reachable' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Provider test failed',
      };
    }
  }
}

/** Anthropic Messages API. */
export class AnthropicMessagesProvider implements AiProvider {
  readonly id = 'anthropic' as const;
  readonly capabilities = { chat: true, jsonMode: true };
  private readonly limiter: ProviderConcurrencyLimiter;
  private readonly timeoutMs: number;
  private readonly config: Required<
    Pick<AiAdapterConfig, 'apiKey' | 'fetchImpl' | 'now' | 'sleep'>
  > & {
    baseUrl: string;
    defaultModel: string;
  };

  constructor(config: AiAdapterConfig) {
    this.config = {
      apiKey: config.apiKey,
      baseUrl: (config.baseUrl || DEFAULT_BASE_URLS.anthropic).replace(/\/+$/, ''),
      defaultModel: config.defaultModel || DEFAULT_MODELS.anthropic,
      fetchImpl: config.fetchImpl ?? fetch,
      now: config.now ?? (() => Date.now()),
      sleep: config.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
    };
    this.limiter = new ProviderConcurrencyLimiter(config.maxConcurrent ?? 2);
    this.timeoutMs = config.timeoutMs ?? 60_000;
  }

  async complete(input: AiCompletionInput): Promise<AiCompletionResult> {
    const model = input.model || this.config.defaultModel;
    const startedAt = this.config.now();
    const result = await withAiRetry(this.config, this.limiter, this.timeoutMs, async () => {
      const response = await this.config.fetchImpl(`${this.config.baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'x-api-key': this.config.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          max_tokens: input.maxTokens ?? MAX_TOKENS,
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.system ? { system: input.system } : {}),
          messages: input.messages,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        throw classifyAiHttp(response.status, await response.text());
      }
      const json = (await response.json().catch(() => null)) as {
        content?: { type?: unknown; text?: unknown }[];
        model?: unknown;
        usage?: UsageLike;
      } | null;
      const text = (json?.content ?? [])
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => String(block.text))
        .join('');
      if (!text) {
        throw new AiProviderError('AI_UNKNOWN', 'AI provider returned an unexpected shape');
      }
      const tokens = readTokens(json?.usage);
      return {
        text,
        model: typeof json?.model === 'string' ? json.model : model,
        tokensIn: tokens.tokensIn,
        tokensOut: tokens.tokensOut,
        latencyMs: this.config.now() - startedAt,
      };
    });
    return result;
  }

  async test(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.complete({ messages: [{ role: 'user', content: 'ping' }], maxTokens: 8 });
      return { ok: true, message: 'Provider reachable' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Provider test failed',
      };
    }
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: unknown }[] } }[];
  usageMetadata?: UsageLike;
  error?: { message?: unknown };
}

/** Google Gemini generateContent API. */
export class GeminiProvider implements AiProvider {
  readonly id = 'gemini' as const;
  readonly capabilities = { chat: true, jsonMode: true };
  private readonly limiter: ProviderConcurrencyLimiter;
  private readonly timeoutMs: number;
  private readonly config: Required<
    Pick<AiAdapterConfig, 'apiKey' | 'fetchImpl' | 'now' | 'sleep'>
  > & {
    baseUrl: string;
    defaultModel: string;
  };

  constructor(config: AiAdapterConfig) {
    this.config = {
      apiKey: config.apiKey,
      baseUrl: (config.baseUrl || DEFAULT_BASE_URLS.gemini).replace(/\/+$/, ''),
      defaultModel: config.defaultModel || DEFAULT_MODELS.gemini,
      fetchImpl: config.fetchImpl ?? fetch,
      now: config.now ?? (() => Date.now()),
      sleep: config.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
    };
    this.limiter = new ProviderConcurrencyLimiter(config.maxConcurrent ?? 2);
    this.timeoutMs = config.timeoutMs ?? 60_000;
  }

  async complete(input: AiCompletionInput): Promise<AiCompletionResult> {
    const model = input.model || this.config.defaultModel;
    const startedAt = this.config.now();
    const result = await withAiRetry(this.config, this.limiter, this.timeoutMs, async () => {
      const contents = input.messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));
      const response = await this.config.fetchImpl(
        `${this.config.baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.config.apiKey },
          body: JSON.stringify({
            contents,
            ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : {}),
            generationConfig: {
              maxOutputTokens: input.maxTokens ?? MAX_TOKENS,
              ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
            },
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      if (!response.ok) {
        throw classifyAiHttp(response.status, await response.text());
      }
      const json = (await response.json().catch(() => null)) as GeminiResponse | null;
      const text = (json?.candidates?.[0]?.content?.parts ?? [])
        .filter((part) => typeof part?.text === 'string')
        .map((part) => String(part.text))
        .join('');
      if (!text) {
        throw new AiProviderError('AI_UNKNOWN', 'AI provider returned an unexpected shape');
      }
      const tokens = readTokens(json?.usageMetadata);
      return {
        text,
        model,
        tokensIn: tokens.tokensIn,
        tokensOut: tokens.tokensOut,
        latencyMs: this.config.now() - startedAt,
      };
    });
    return result;
  }

  async test(): Promise<{ ok: boolean; message: string }> {
    try {
      await this.complete({ messages: [{ role: 'user', content: 'ping' }], maxTokens: 8 });
      return { ok: true, message: 'Provider reachable' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Provider test failed',
      };
    }
  }
}

export function buildAiProvider(id: AiProviderId, config: AiAdapterConfig): AiProvider {
  switch (id) {
    case 'anthropic':
      return new AnthropicMessagesProvider(config);
    case 'gemini':
      return new GeminiProvider(config);
    default:
      return new OpenAiChatProvider(id, config);
  }
}
