import { encryptSecret, decryptSecret } from '@/server/security/crypto';
import type { Principal } from '@/server/domain/principal';
import { assertCan } from '@/server/domain/authorization';
import { NotFoundError, ValidationError } from '@/server/domain/errors';
import {
  buildAiProvider,
  type AiProvider,
  type AiProviderId,
  DEFAULT_MODELS,
} from '@/server/providers/ai/adapters';
import type { AiProviderConfigRepository } from '@/server/infrastructure/db/ai-repository';
import type { AiProviderConfig } from '@/db/schema';

export const AI_PROVIDERS: readonly AiProviderId[] = [
  'openai',
  'anthropic',
  'gemini',
  'openai_compatible',
];

export interface AiProviderView {
  id: string;
  provider: AiProviderConfig['provider'];
  label: string;
  keyPreview: string;
  baseUrl: string | null;
  defaultModel: string | null;
  enabled: boolean;
  lastTestedAt: number | null;
  lastTestStatus: 'success' | 'error' | null;
  lastTestError: string | null;
  createdAt: number;
}

function toView(row: AiProviderConfig): AiProviderView {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    keyPreview: row.keyPreview,
    baseUrl: row.baseUrl,
    defaultModel: row.defaultModel,
    enabled: row.enabled,
    lastTestedAt: row.lastTestedAt,
    lastTestStatus: row.lastTestStatus,
    lastTestError: row.lastTestError,
    createdAt: row.createdAt,
  };
}

export interface AiProviderRegistryDeps {
  providerConfigs: AiProviderConfigRepository;
  encryptionKey: string;
}

/**
 * Org-scoped AI provider configuration and runtime registry (Phase 7).
 * API keys are AES-GCM encrypted at rest and are never returned by any
 * service or API response — only a masked preview.
 */
export class AiProviderService {
  constructor(private readonly deps: AiProviderRegistryDeps) {}

  async create(
    principal: Principal,
    input: {
      orgId: string;
      provider: AiProviderId;
      label: string;
      apiKey: string;
      baseUrl?: string | null | undefined;
      defaultModel?: string | null | undefined;
    },
  ): Promise<AiProviderView> {
    assertCan(principal, input.orgId, 'project:create');
    if (input.apiKey.trim().length < 8) {
      throw new ValidationError('API key looks too short');
    }
    const encrypted = await encryptSecret(input.apiKey.trim(), this.deps.encryptionKey);
    const row = await this.deps.providerConfigs.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      provider: input.provider,
      label: input.label.trim(),
      encryptedApiKey: encrypted,
      keyPreview: `${input.apiKey.trim().slice(0, 3)}…${input.apiKey.trim().slice(-4)}`,
      baseUrl: input.baseUrl?.trim() || null,
      defaultModel: input.defaultModel?.trim() || DEFAULT_MODELS[input.provider],
      createdBy: principal.userId,
    });
    return toView(row);
  }

  async list(principal: Principal, orgId: string): Promise<AiProviderView[]> {
    assertCan(principal, orgId, 'project:read');
    const rows = await this.deps.providerConfigs.listByOrg(orgId);
    return rows.map(toView);
  }

  async delete(principal: Principal, orgId: string, id: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.deps.providerConfigs.delete(id, orgId);
    if (!deleted) throw new NotFoundError('AI provider configuration not found');
  }

  async update(
    principal: Principal,
    orgId: string,
    id: string,
    patch: {
      label?: string | undefined;
      enabled?: boolean | undefined;
      defaultModel?: string | null | undefined;
      baseUrl?: string | null | undefined;
      apiKey?: string | undefined;
    },
  ): Promise<AiProviderView> {
    assertCan(principal, orgId, 'project:create');
    const update: Parameters<AiProviderConfigRepository['update']>[2] = {};
    if (patch.label !== undefined) update.label = patch.label.trim();
    if (patch.enabled !== undefined) update.enabled = patch.enabled;
    if (patch.defaultModel !== undefined) update.defaultModel = patch.defaultModel?.trim() || null;
    if (patch.baseUrl !== undefined) update.baseUrl = patch.baseUrl?.trim() || null;
    if (patch.apiKey !== undefined) {
      if (patch.apiKey.trim().length < 8) {
        throw new ValidationError('API key looks too short');
      }
      update.encryptedApiKey = await encryptSecret(patch.apiKey.trim(), this.deps.encryptionKey);
      update.keyPreview = `${patch.apiKey.trim().slice(0, 3)}…${patch.apiKey.trim().slice(-4)}`;
    }
    const row = await this.deps.providerConfigs.update(id, orgId, update);
    if (!row) throw new NotFoundError('AI provider configuration not found');
    return toView(row);
  }

  async test(
    principal: Principal,
    orgId: string,
    id: string,
  ): Promise<{ ok: boolean; message: string }> {
    assertCan(principal, orgId, 'project:create');
    const row = await this.deps.providerConfigs.findByIdInOrg(id, orgId);
    if (!row) throw new NotFoundError('AI provider configuration not found');
    const provider = await this.instantiate(row);
    const result = await provider.test();
    await this.deps.providerConfigs.update(id, orgId, {
      lastTestedAt: Math.floor(Date.now() / 1000),
      lastTestStatus: result.ok ? 'success' : 'error',
      lastTestError: result.ok ? null : result.message.slice(0, 500),
    });
    return result;
  }

  /** Builds the runtime adapter for one stored config (decrypts the key). */
  async instantiate(row: AiProviderConfig): Promise<AiProvider> {
    const apiKey = await decryptSecret(row.encryptedApiKey, this.deps.encryptionKey);
    return buildAiProvider(row.provider, {
      apiKey,
      baseUrl: row.baseUrl,
      defaultModel: row.defaultModel,
    });
  }

  /**
   * Instantiates all enabled adapters for the org, keyed by provider id.
   * Engines referenced by a visibility config must exist here.
   */
  async registryForOrg(orgId: string): Promise<Map<AiProviderId, AiProvider>> {
    const rows = await this.deps.providerConfigs.listEnabledByOrg(orgId);
    const registry = new Map<AiProviderId, AiProvider>();
    for (const row of rows) {
      if (!registry.has(row.provider)) {
        registry.set(row.provider, await this.instantiate(row));
      }
    }
    return registry;
  }
}
