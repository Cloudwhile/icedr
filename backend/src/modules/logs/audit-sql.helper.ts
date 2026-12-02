import { PrismaService } from '../../database/prisma.service';
import { Prisma, type AuditEvent } from '../../generated/prisma/client';
import type { AuditEventFilters, AuditScope } from './audit-events';

export type RawAuditEventRow = Omit<AuditEvent, 'createdAt'> & {
  createdAt: Date | string;
};

export type AuditSqlResultQueryParams = {
  actionFilter: Prisma.StringFilter | string | undefined;
  createdFrom: Date | undefined;
  effectiveCreatedTo: Date;
  filters: AuditEventFilters;
  scope: AuditScope;
};

function resolveOrderBySql(filters: AuditEventFilters) {
  const sortBy = ['createdAt', 'action', 'actor'].includes(filters.sortBy ?? '')
    ? (filters.sortBy ?? 'createdAt')
    : 'createdAt';
  const direction = filters.sortDirection === 'asc' ? 'asc' : 'desc';
  if (sortBy === 'createdAt') {
    return direction === 'asc'
      ? Prisma.raw('created_at asc, id asc')
      : Prisma.raw('created_at desc, id desc');
  }
  if (sortBy === 'action') {
    return direction === 'asc'
      ? Prisma.raw('action asc, created_at desc, id desc')
      : Prisma.raw('action desc, created_at desc, id desc');
  }
  return direction === 'asc'
    ? Prisma.raw('actor asc, created_at desc, id desc')
    : Prisma.raw('actor desc, created_at desc, id desc');
}

function normalizeFilterParams(params: AuditSqlResultQueryParams) {
  const workspaceId =
    params.scope.kind === 'workspace' ? params.scope.workspaceId : null;
  const exactAction =
    typeof params.actionFilter === 'string' ? params.actionFilter : null;
  const isSystemResource =
    params.filters.resourceType === 'system' && exactAction === null;
  const actionPrefix =
    params.actionFilter &&
    typeof params.actionFilter === 'object' &&
    typeof params.actionFilter.startsWith === 'string'
      ? params.actionFilter.startsWith
      : null;
  const shareToken = params.filters.shareToken?.trim() || null;
  const nodeId = params.filters.nodeId?.trim() || null;
  const actor = params.filters.actor ?? null;
  return {
    actionPrefix,
    actor,
    exactAction,
    isSystemResource,
    nodeId,
    shareToken,
    workspaceId,
  };
}

const sqliteFailedPredicate = Prisma.sql`(
  lower(trim(case
    when json_type(metadata, '$.result') = 'text'
      then json_extract(metadata, '$.result')
    when json_type(metadata, '$.status') = 'text'
      then json_extract(metadata, '$.status')
    else ''
  end, char(9) || char(10) || char(11) || char(12) || char(13)
    || char(32) || char(160) || char(5760) || char(8192)
    || char(8193) || char(8194) || char(8195) || char(8196)
    || char(8197) || char(8198) || char(8199) || char(8200)
    || char(8201) || char(8202) || char(8232) || char(8233)
    || char(8239) || char(8287) || char(12288) || char(65279)))
    in ('failed', 'failure', 'error', 'denied', 'rejected', 'locked')
  or json_type(metadata, '$.success') in ('false')
  or action glob '*failed'
  or action glob '*failure'
  or action glob '*blocked'
  or action glob '*denied'
  or action glob '*rejected'
  or action glob '*locked'
  or action glob '*rate_limited'
)`;

const postgresFailedPredicate = Prisma.sql`(
  lower(btrim(case
    when jsonb_typeof(metadata->'result') = 'string'
      then metadata->>'result'
    when jsonb_typeof(metadata->'status') = 'string'
      then metadata->>'status'
    else ''
  end, chr(9) || chr(10) || chr(11) || chr(12) || chr(13)
    || chr(32) || chr(160) || chr(5760) || chr(8192)
    || chr(8193) || chr(8194) || chr(8195) || chr(8196)
    || chr(8197) || chr(8198) || chr(8199) || chr(8200)
    || chr(8201) || chr(8202) || chr(8232) || chr(8233)
    || chr(8239) || chr(8287) || chr(12288) || chr(65279)))
    in ('failed', 'failure', 'error', 'denied', 'rejected', 'locked')
  or metadata->'success' = 'false'::jsonb
  or action ~ '(failed|failure|blocked|denied|rejected|locked|rate_limited)$'
)`;

export async function queryAuditPagedRowsByResult(
  prisma: PrismaService,
  params: AuditSqlResultQueryParams & {
    limit: number;
    offset: number;
    result: 'failed' | 'success';
  },
): Promise<RawAuditEventRow[]> {
  const {
    actionPrefix,
    actor,
    exactAction,
    isSystemResource,
    nodeId,
    shareToken,
    workspaceId,
  } = normalizeFilterParams(params);
  const orderBy = resolveOrderBySql(params.filters);

  if (prisma.isSqlite()) {
    return prisma.$queryRaw<RawAuditEventRow[]>(Prisma.sql`
      select
        id,
        action,
        actor,
        target,
        workspace_id as workspaceId,
        share_token as shareToken,
        node_id as nodeId,
        metadata,
        created_at as createdAt
      from audit_events
      where (${params.createdFrom === null || params.createdFrom === undefined} or created_at >= ${params.createdFrom ?? new Date(0)})
        and created_at <= ${params.effectiveCreatedTo}
        and (${params.scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
        and (${params.scope.kind !== 'system'} or workspace_id is null)
        and (${exactAction === null} or action = ${exactAction ?? ''})
        and (${actionPrefix === null} or action glob ${`${actionPrefix ?? ''}*`})
        and (${!isSystemResource} or (not (action glob 'file.*') and not (action glob 'share.*') and not (action glob 'transfer.*')))
        and (${shareToken === null} or share_token = ${shareToken ?? ''})
        and (${nodeId === null} or node_id = ${nodeId ?? ''})
        and (${actor === null} or actor = ${actor ?? ''})
        and (case when ${sqliteFailedPredicate} then 'failed' else 'success' end) = ${params.result}
      order by ${orderBy}
      limit ${params.limit}
      offset ${params.offset}
    `);
  }

  return prisma.$queryRaw<RawAuditEventRow[]>(Prisma.sql`
    select
      id,
      action,
      actor,
      target,
      workspace_id as "workspaceId",
      share_token as "shareToken",
      node_id as "nodeId",
      metadata,
      created_at as "createdAt"
    from audit_events
    where (${params.createdFrom === null || params.createdFrom === undefined} or created_at >= ${params.createdFrom ?? new Date(0)})
      and created_at <= ${params.effectiveCreatedTo}
      and (${params.scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
      and (${params.scope.kind !== 'system'} or workspace_id is null)
      and (${exactAction === null} or action = ${exactAction ?? ''})
      and (${actionPrefix === null} or action like ${`${actionPrefix ?? ''}%`})
      and (${!isSystemResource} or (action not like 'file.%' and action not like 'share.%' and action not like 'transfer.%'))
      and (${shareToken === null} or share_token = ${shareToken ?? ''})
      and (${nodeId === null} or node_id = ${nodeId ?? ''})
      and (${actor === null} or actor = ${actor ?? ''})
      and (case when ${postgresFailedPredicate} then 'failed' else 'success' end) = ${params.result}
    order by ${orderBy}
    limit ${params.limit}
    offset ${params.offset}
  `);
}
