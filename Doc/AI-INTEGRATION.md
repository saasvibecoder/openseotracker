# AI Integration (Phase 7)

Phase 7 adds three capabilities on top of the existing Phase 0–6 architecture,
without introducing a second job system, a second auth path, or a new provider
client convention:

1. **AI Visibility Intelligence** — measure how a brand/domain appears in
   AI-generated answers (mentions, citations, sentiment, share of voice).
2. **AI SEO Assistant** — a chat assistant that answers project questions by
   calling existing application services through a read-only tool registry.
3. **MCP Server** — a JSON-RPC 2.0 endpoint exposing the same read-only tools
   to external AI clients (Claude Desktop, Cursor, …) via personal API tokens.

Specification boundary honored: no backlink/AI-SEO-recommendation generation,
no billing, no undocumented scraping of consumer AI chat interfaces.

## 1. Architecture

```
Astro app worker                         Cloudflare jobs worker
├─ /api/ai/*            (providers)      ├─ queue consumer: ai_visibility.run
├─ /api/ai-visibility/* (visibility)     └─ cron: ai_visibility.dispatch_due
├─ /api/assistant/*     (assistant chat)       (every 15 min, jobs.requeue_stale style)
├─ /api/mcp             (JSON-RPC 2.0, bearer token, auth: none)
└─ composition.ts builds all services   ← shared D1 (Drizzle), R2, Queues
```

- The **AI provider layer** (`src/server/providers/ai/adapters.ts`) is the only
  code that talks to OpenAI/Anthropic/Gemini. Both visibility runs and the
  assistant go through it; there is no second HTTP client convention.
- Assistant tools and MCP tools call **existing application services** through
  `src/server/assistant/tools.ts`; they never query D1 directly and never
  invent metrics.
- Tenant isolation is enforced inside the services (org-scoped repositories +
  `assertCan`), so a leaked tool call or MCP token cannot cross organizations.

## 2. AI provider abstraction

`AiProvider` interface (`src/server/providers/ai/adapters.ts`):

- `complete(input): Promise<AiCompletionResult>` — one chat completion with
  optional system prompt and JSON-mode hint.
- Adapters: `OpenAiChatProvider` (`openai`, `openai_compatible` — any
  OpenAI-compatible base URL), `AnthropicMessagesProvider` (`anthropic`),
  `GeminiProvider` (`gemini`). `DEFAULT_MODELS` / `DEFAULT_BASE_URLS` per kind.
- `buildAiProvider(kind, apiKey, model?, baseUrl?)` — capability-detected
  construction; unknown kinds are rejected.
- `withAiRetry` — bounded 3-attempt retry with jitter, reusing the Phase 2
  `ProviderConcurrencyLimiter`; `classifyAiHttp` maps status codes to
  `AI_UNAUTHORIZED` / `AI_RATE_LIMITED` / `AI_TIMEOUT` / `AI_UNAVAILABLE` /
  `AI_BAD_REQUEST` / `AI_UNKNOWN` provider error codes.
- `extractJsonObject` — parses a JSON object out of a model reply that may be
  wrapped in prose or code fences (used by the assistant loop).

Configuration storage (`ai_provider_configs`):

- API keys are encrypted at rest with AES-256-GCM (`encryptSecret` /
  `decryptSecret` in `src/server/security/crypto.ts`, keyed from
  `ENCRYPTION_KEY`) and are **never returned by the API** — responses carry a
  masked `keyPreview` only.
- Per-organization rows (`provider`, `label`, `model`, `baseUrl`, `enabled`);
  `AiProviderService.registryForOrg(orgId)` returns the enabled engines a run
  or the assistant may use.
- **Costs are not estimated.** Usage rows record `providerCost: null`; the
  token counts reported by the provider (when present) are stored verbatim.
  Live provider spend cannot be verified in this environment (no credentials —
  same status as DataForSEO in Phases 2/5/6).

## 3. AI Visibility Intelligence

Domain logic lives in `src/server/domain/ai-visibility.ts` (pure, unit-tested):

- `detectMentions(text, brand, competitors)` — word-boundary regex matching;
  a competitor mention at the same spot shadows the brand mention.
- `classifySentiment(text, brand)` — lexicon heuristic over a ±80-char window
  around the mention (`positive|negative|neutral`). This is a documented
  heuristic, **not** a claim about model-verified sentiment.
- `extractCitations(text, targetDomain)` — URL extraction, dedup, target
  matching (exact host or `www.`/subdomain variant).
- `shareOfVoice`, `aggregateSentiment`, `normalizePrompt`,
  `normalizeBrandName`, `nextAiRunAt`.

Execution flow (`AiVisibilityRunService.execute`):

1. Config (target brand/domain, engines, frequency) → prompts (max 100 per
   config, deduplicated by normalized text).
2. For each enabled engine × prompt: call the provider, store the raw response
   (`ai_visibility_responses`, unique per `(run, prompt, engine)` so duplicate
   queue deliveries cannot duplicate rows), then derive mentions, citations,
   and per-response usage.
3. Per-engine failures are recorded on the response row and do not fail the
   run; a run with every engine failing ends `error` with a safe message.
4. Usage events are written with `operationType: 'ai_visibility'` and
   `providerCost: null` (no estimation).

Scheduling: `ai_visibility_schedules` (one per config) + the
`ai_visibility.dispatch_due` cron task (`AiVisibilitySchedulingService.dispatchDue`)
create a `scheduled` run and dispatch one `ai_visibility.run` job per config
with idempotency key `ai-visibility:scheduled:<configId>:<nextRunAt>`. Manual
runs use `ai-visibility:run:<runId>`.

Analytics (`AiVisibilityAnalyticsService`): overview (mentions, sentiment
split, share of voice vs competitors, top cited domains, engine comparison,
prompt coverage) and history (per-day series over a date range).

### Limitations

- Detection is text-based over provider answers; it cannot see citations the
  model surfaces only as UI chrome, and providers may change answer formats.
- Sentiment is a lexicon heuristic, not an ML classifier.
- **Live AI provider verification is blocked in this environment**: no OpenAI/
  Anthropic/Gemini credentials exist here, so all provider paths are covered by
  mocked-provider tests only. Deployed verification requires real keys.

## 4. AI SEO Assistant

`src/server/application/ai-assistant-service.ts` + `src/server/assistant/tools.ts`:

- Conversations (`ai_conversations`) are owned by the creating user and scoped
  to their org; messages (`ai_messages`) persist `user`, `assistant`, and
  `tool` roles.
- The orchestration loop sends the conversation + a system prompt to the org's
  enabled provider and expects a JSON reply of either
  `{"tool": "<name>", "args": {...}}` or `{"answer": "..."}`. Tool calls are
  executed against the read-only registry (max 3 iterations), results are
  persisted as `tool` messages, and the final answer is returned.
- Tool registry (read-only, all org/project-scoped through existing services):
  `get_project_overview`, `get_keyword_research`, `get_rank_tracking`,
  `get_backlink_analysis`, `get_site_audit`, `get_ai_visibility`,
  `get_visibility_history`, `generate_seo_report`.
- No provider configured ⇒ a safe "no engine available" error message; the
  assistant never fabricates data when tools fail (tool errors become
  assistant-visible error messages).

## 5. MCP server

`src/server/application/mcp-service.ts` + `POST /api/mcp` (JSON-RPC 2.0):

- Personal tokens (`mcp_…`, shown once) are stored **SHA-256 hashed** in
  `mcp_api_keys` with org + role (`member`); auth is `Authorization: Bearer
<token>`. Invalid/revoked tokens get `UnauthorizedError`.
- `authenticate` builds a synthetic principal bound to the token's org, so
  every tool call is tenant-scoped exactly like a dashboard request.
- Methods: `initialize`, `ping`, `tools/list`, `tools/call` over the same
  read-only tool registry as the assistant. Protocol and tool-execution errors
  are returned as JSON-RPC error objects (`code: -32000` for tool failures),
  never as transport failures.
- External clients never receive database credentials or unrestricted backend
  access — only the listed tools, under the token's org and role.
- Token management: `POST /api/mcp/keys` (create, one-time plaintext
  response), `GET /api/mcp/keys`, `DELETE /api/mcp/keys/:id` (revoke).

## 6. Background processing

- Job type `ai_visibility.run` — payload `{configId, runId}`; executor
  `registerAiVisibilityExecutor` (composition root) takes org/project from the
  **job row**, so a tampered queue payload cannot read another tenant's config.
- Idempotency: unique `(run, prompt, engine)` response rows + job
  idempotency keys make duplicate queue deliveries no-ops.
- Cron `ai_visibility.dispatch_due` (every 15 min in `workers/jobs/main.ts`)
  advances schedules and dispatches due runs; a config with no active prompts
  is skipped and its schedule re-based instead of dispatching an empty run.

## 7. Database

Migration `0007_damp_post.sql` adds twelve tables (all org-scoped, cascade
delete; see Doc/DATABASE.md §Phase 7):

`ai_provider_configs`, `ai_visibility_configs`, `ai_visibility_prompts`,
`ai_visibility_runs`, `ai_visibility_responses`, `ai_visibility_mentions`,
`ai_visibility_citations`, `ai_visibility_competitors`,
`ai_visibility_schedules`, `ai_conversations`, `ai_messages`, `mcp_api_keys`.

## 8. API surface

| Endpoint                                                                              | Purpose                                                     |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `POST/GET /api/ai/providers`, `PATCH/DELETE /api/ai/providers/:id`                    | Engine credentials (encrypted, masked)                      |
| `POST /api/ai/providers/:id/test`                                                     | Connectivity probe (live call; blocked without credentials) |
| `POST/GET /api/ai-visibility/configs`, `GET/PATCH/DELETE …/configs/:id`               | Visibility configurations                                   |
| `POST/GET …/configs/:id/prompts`, `DELETE /api/ai-visibility/prompts/:id`             | Monitored prompts                                           |
| `POST …/configs/:id/run`, `GET …/configs/:id/runs`, `GET /api/ai-visibility/runs/:id` | Run execution + history                                     |
| `GET/POST …/configs/:id/competitors`, `DELETE /api/ai-visibility/competitors/:id`     | Competitor comparison                                       |
| `GET …/configs/:id/overview`, `GET …/configs/:id/history`                             | Analytics                                                   |
| `POST/GET /api/assistant/conversations`, `POST …/:id/messages`, `GET …/:id`           | Assistant chat                                              |
| `POST/GET /api/mcp/keys`, `DELETE /api/mcp/keys/:id`                                  | MCP token management                                        |
| `POST /api/mcp`                                                                       | MCP JSON-RPC 2.0 endpoint (bearer token)                    |

All endpoints authenticate, validate with Zod, enforce org membership +
project roles (`project:create` for mutations), and apply the shared rate
limiters.

## 9. Testing status

- `tests/unit/ai-domain.test.ts` (19 tests): mention detection, sentiment
  heuristic, citation extraction, share of voice, schedule math.
- `tests/integration/ai.test.ts` (18 tests): encrypted key storage + masked
  previews, viewer/cross-org denials, config/prompt/competitor CRUD, run
  execution with a mocked provider (mentions/citations/usage persistence),
  duplicate-queue-delivery safety, executor tenant context, cron dispatch +
  schedule advance, assistant tool loop and privacy, MCP token lifecycle and
  tenant-isolated tool calls.
- Full suite: 276 tests passing (22 files), `tsc --noEmit`, ESLint
  `--max-warnings=0`, Prettier, production build, and 8 Playwright e2e tests
  all green at time of writing.
