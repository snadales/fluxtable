import { NextRequest } from 'next/server';
import { db } from '@/db';
import { auditLogs } from '@/db/schema';
import { authenticateRequest, type AuthContext } from '@/lib/auth/auth-guard';

export interface ResolvedActor {
  actorType: 'user' | 'api_token' | 'system';
  actorId: string;
  actorName: string;
  actorEmail?: string;
  agentClient: 'n8n' | 'antigravity' | 'claude' | 'external_script' | 'human' | 'system';
}

export function actorFromIdentity(user: NonNullable<AuthContext['user']>): ResolvedActor {
  if (!user.isApiToken) {
    return { actorType: 'user', actorId: user.id, actorName: user.name ?? user.email,
      actorEmail: user.email, agentClient: 'human' };
  }
  const client = user.agentClient;
  return { actorType: 'api_token', actorId: user.id, actorName: user.name ?? user.id,
    agentClient: client === 'n8n' || client === 'antigravity' || client === 'claude' ? client : 'external_script' };
}

export async function resolveActor(req: NextRequest): Promise<ResolvedActor> {
  const { authenticated, user } = await authenticateRequest(req);
  if (authenticated && user) return actorFromIdentity(user);
  return { actorType: 'system', actorId: 'system_core', actorName: 'FluxTable Engine', agentClient: 'system' };
}

export async function logAuditAction(params: {
  workspaceId: string;
  tableId: string;
  recordId: string;
  action: 'create' | 'update' | 'delete' | 'restore';
  actor: ResolvedActor;
  changedFields?: Record<string, { old: any; new: any }>;
  ipAddress?: string;
  userAgent?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      workspaceId: params.workspaceId as any,
      tableId: params.tableId as any,
      recordId: params.recordId as any,
      action: params.action,
      actorType: params.actor.actorType,
      actorId: params.actor.actorId,
      actorEmail: params.actor.actorEmail,
      ipAddress: params.ipAddress || '127.0.0.1',
      userAgent: params.userAgent,
      changedFields: params.changedFields,
    });
  } catch (err) {
    console.error('Error registrando auditoría:', err);
  }
}

export function buildActorLineage(
  existingLineage: any = {},
  action: 'create' | 'update' | 'read',
  actor: ResolvedActor
) {
  const lineage = { ...(existingLineage || {}) };
  const stamp = {
    actor: actor.agentClient,
    name: actor.actorName,
    timestamp: new Date().toISOString(),
  };

  if (action === 'create' || !lineage.createdBy) {
    lineage.createdBy = stamp;
  }
  
  if (action === 'update') {
    lineage.updatedBy = stamp;
  }

  if (action === 'read') {
    if (!lineage.readBy) lineage.readBy = [];
    // Mantener solo los últimos 5 accesos
    lineage.readBy.push(stamp);
    if (lineage.readBy.length > 5) {
      lineage.readBy = lineage.readBy.slice(-5);
    }
  }

  return lineage;
}
