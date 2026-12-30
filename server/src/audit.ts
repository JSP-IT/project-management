import type { Queryable } from './db/database.ts';

export interface AuditEntry {
  /** The account that did it, or null for the application itself. */
  actorId: number | null;
  action: string;
  entity: 'user' | 'project' | 'member' | 'milestone' | 'task' | 'note' | 'link' | 'cost' | 'settings' | 'export';
  entityId?: number | null;
  /** The project that it is about, also when the entity is a part of it. */
  projectId?: number | null;
  /** Names of the changed fields. Values are never logged. */
  fields?: string[];
  /** Only a role or a status, such as "employee > manager" or "done". */
  detail?: string;
}

/** Writes to the audit log in the same transaction as the change, so that neither exists without the other. */
export async function audit(tx: Queryable, at: Date, entry: AuditEntry): Promise<void> {
  await tx.query('INSERT INTO audit_log (at, actor_id, action, entity, entity_id, project_id, fields, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
    at,
    entry.actorId,
    entry.action,
    entry.entity,
    entry.entityId ?? null,
    entry.projectId ?? (entry.entity === 'project' ? (entry.entityId ?? null) : null),
    entry.fields ?? [],
    entry.detail ?? '',
  ]);
}
