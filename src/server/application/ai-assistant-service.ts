import type { Principal } from '@/server/domain/principal';
import { assertCan } from '@/server/domain/authorization';
import { NotFoundError, ValidationError } from '@/server/domain/errors';
import { extractJsonObject } from '@/server/providers/ai/adapters';
import type { AiProviderService } from './ai-provider-service';
import type {
  AiConversationRepository,
  AiMessageRepository,
} from '@/server/infrastructure/db/ai-repository';
import type { AiConversation, AiMessage } from '@/db/schema';
import {
  executeAssistantTool,
  toolSpecsForPrompt,
  type AssistantToolDeps,
} from '@/server/assistant/tools';

const MAX_TOOL_ITERATIONS = 3;
const HISTORY_WINDOW = 20;

export class AiProviderNotConfiguredError extends ValidationError {
  constructor() {
    super('No AI provider is configured for this organization');
  }
}

export interface AssistantReply {
  conversationId: string;
  messageId: string;
  content: string;
  toolCalls: Array<{ tool: string; args: Record<string, unknown> }>;
}

/**
 * AI SEO assistant (Phase 7, Doc/AI-INTEGRATION.md §4).
 *
 * The assistant answers questions about a project using the tool registry
 * (which calls existing application services) and the org's configured AI
 * provider. Orchestration loop: model may request up to MAX_TOOL_ITERATIONS
 * tools; tool results are persisted as `tool` messages so conversations are
 * auditable. No tool can cross tenant boundaries: the principal is always the
 * caller's, and every underlying service re-checks authorization.
 */
export class AiAssistantService {
  constructor(
    private readonly conversations: AiConversationRepository,
    private readonly messages: AiMessageRepository,
    private readonly providerService: AiProviderService,
    private readonly tools: AssistantToolDeps,
  ) {}

  async createConversation(
    principal: Principal,
    input: { orgId: string; projectId?: string | null | undefined; title?: string | undefined },
  ): Promise<AiConversation> {
    assertCan(principal, input.orgId, 'project:read');
    if (input.projectId) {
      await this.tools.projects.get(principal, input.orgId, input.projectId);
    }
    return this.conversations.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      userId: principal.userId,
      title: input.title?.trim() || 'New conversation',
    });
  }

  async listConversations(principal: Principal, orgId: string): Promise<AiConversation[]> {
    assertCan(principal, orgId, 'project:read');
    return this.conversations.listByOrgUser(orgId, principal.userId);
  }

  async getConversation(
    principal: Principal,
    orgId: string,
    conversationId: string,
  ): Promise<{ conversation: AiConversation; messages: AiMessage[] }> {
    assertCan(principal, orgId, 'project:read');
    const conversation = await this.conversations.findById(conversationId, orgId);
    if (!conversation || conversation.userId !== principal.userId) {
      throw new NotFoundError('Conversation not found');
    }
    return { conversation, messages: await this.messages.listByConversation(conversationId) };
  }

  async archiveConversation(
    principal: Principal,
    orgId: string,
    conversationId: string,
  ): Promise<void> {
    assertCan(principal, orgId, 'project:read');
    const conversation = await this.conversations.findById(conversationId, orgId);
    if (!conversation || conversation.userId !== principal.userId) {
      throw new NotFoundError('Conversation not found');
    }
    await this.conversations.archive(conversationId, orgId);
  }

  private async buildProvider(principal: Principal, orgId: string) {
    const registry = await this.providerService.registryForOrg(orgId);
    const provider = registry.values().next().value;
    if (!provider) throw new AiProviderNotConfiguredError();
    void principal;
    return provider;
  }

  private systemPrompt(principal: Principal): string {
    return [
      'You are the OpenSeoTracker SEO assistant. You answer questions about the user’s',
      'SEO data using ONLY the provided tools — never invent metrics, positions, counts',
      'or costs. If a tool has not returned the data, say so.',
      '',
      `Acting user id: ${principal.userId}. Organization id: ${principal.membership?.orgId}.`,
      'All tool results are already scoped to this organization.',
      '',
      'Available tools:',
      toolSpecsForPrompt(),
      '',
      'Reply rules — answer with exactly one JSON object and nothing else:',
      '{"tool": "<tool name>", "args": { ... }} to call a tool, or',
      '{"answer": "<markdown answer>"} to reply to the user.',
    ].join('\n');
  }

  async postMessage(
    principal: Principal,
    orgId: string,
    conversationId: string,
    content: string,
  ): Promise<AssistantReply> {
    assertCan(principal, orgId, 'project:read');
    const conversation = await this.conversations.findById(conversationId, orgId);
    if (!conversation || conversation.userId !== principal.userId) {
      throw new NotFoundError('Conversation not found');
    }
    const text = content.trim();
    if (text.length === 0) throw new ValidationError('Message content is required');
    if (text.length > 8000) throw new ValidationError('Message is too long (max 8000 chars)');

    const provider = await this.buildProvider(principal, orgId);

    await this.messages.create({
      id: crypto.randomUUID(),
      orgId,
      conversationId,
      role: 'user',
      content: text,
      toolName: null,
      toolArgs: null,
      tokensIn: null,
      tokensOut: null,
    });

    const history = await this.messages.listByConversation(conversationId, HISTORY_WINDOW);
    const chatHistory = history
      .filter((message) => message.role !== 'tool')
      .map((message) => ({
        role: message.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content:
          message.role === 'assistant' && message.content.trim().startsWith('{')
            ? message.content
            : message.content,
      }));

    const toolCalls: AssistantReply['toolCalls'] = [];
    let finalText: string | null = null;
    let tokensIn: number | null = null;
    let tokensOut: number | null = null;
    const chatTurns: Array<{ role: 'user' | 'assistant'; content: string }> = [...chatHistory];

    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const result = await provider.complete({
        system: this.systemPrompt(principal),
        messages: chatTurns,
        temperature: 0.2,
      });
      tokensIn = result.tokensIn;
      tokensOut = result.tokensOut;
      const parsed = extractJsonObject(result.text);
      const answer = typeof parsed?.answer === 'string' ? parsed.answer : null;
      const toolName = typeof parsed?.tool === 'string' ? parsed.tool : null;

      if (answer !== null) {
        finalText = answer;
        break;
      }
      if (toolName === null) {
        finalText =
          'I could not interpret that request. Ask about your SEO data — for example ' +
          '“show my rank tracking overview” — and I will pull it from the platform.';
        break;
      }

      let toolResult: unknown;
      try {
        toolResult = await executeAssistantTool(
          this.tools,
          principal,
          toolName,
          (parsed?.args ?? {}) as Record<string, unknown>,
        );
      } catch (error) {
        toolResult = {
          error: error instanceof Error ? error.message : 'Tool execution failed',
        };
      }
      toolCalls.push({ tool: toolName, args: (parsed?.args ?? {}) as Record<string, unknown> });
      await this.messages.create({
        id: crypto.randomUUID(),
        orgId,
        conversationId,
        role: 'tool',
        content: JSON.stringify(toolResult).slice(0, 20_000),
        toolName,
        toolArgs: (parsed?.args ?? {}) as Record<string, unknown>,
        tokensIn: null,
        tokensOut: null,
      });
      chatTurns.push({ role: 'assistant', content: result.text });
      chatTurns.push({
        role: 'user',
        content: `Tool "${toolName}" returned:\n${JSON.stringify(toolResult).slice(0, 20_000)}\n\nContinue: call another tool or answer with {"answer": "..."}.`,
      });
    }

    if (finalText === null) {
      finalText = 'I could not complete that request with the available tools.';
    }

    const stored = await this.messages.create({
      id: crypto.randomUUID(),
      orgId,
      conversationId,
      role: 'assistant',
      content: finalText,
      toolName: toolCalls.at(-1)?.tool ?? null,
      toolArgs: toolCalls.length > 0 ? { calls: toolCalls } : null,
      tokensIn,
      tokensOut,
    });
    await this.conversations.touch(conversationId);
    return {
      conversationId,
      messageId: stored.id,
      content: finalText,
      toolCalls,
    };
  }
}
