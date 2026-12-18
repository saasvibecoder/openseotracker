import type { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import type { NewAuditEvent } from '@/db/schema';
import { nowSeconds } from '@/db/clock';

/**
 * Audit logging domain service.
 *
 * Callable from BOTH HTTP handlers and background consumers — it receives all
 * dependencies explicitly and never touches runtime globals. This is the
 * canonical example used to prove the layers: the example API route and the
 * example job executor both call `AuditService.record`.
 */
export class AuditService {
  constructor(private readonly auditEvents: AuditEventRepository) {}

  async record(input: {
    orgId: string;
    actorUserId: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown> | null;
    ip?: string | null;
    occurredAt?: number;
  }): Promise<NewAuditEvent> {
    const event: NewAuditEvent = {
      id: crypto.randomUUID(),
      orgId: input.orgId,
      actorUserId: input.actorUserId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      metadata: input.metadata ?? null,
      ip: input.ip ?? null,
      createdAt: input.occurredAt ?? nowSeconds(),
    };
    await this.auditEvents.insert(event);
    return event;
  }
}
