import { BadRequestException, Injectable } from '@nestjs/common';
import { parseRfc3339Date } from '../../common/http/rfc3339-date';
import { PrismaService } from '../../database/prisma.service';
import { Prisma, type AuditEvent } from '../../generated/prisma/client';
import {
  AuditEventFilters,
  AuditEventPage,
  AuditEventRecord,
  AuditExportFormat,
  AuditOverviewMetrics,
  AuditScope,
  clampAuditLimit,
  clampAuditOffset,
  resolveAuditResourceType,
  resolveAuditResult,
  resolveAuditRiskLevel,
} from './audit-events';

import {
  queryAuditPagedRowsByResult,
  type RawAuditEventRow,
} from './audit-sql.helper';

const auditActionPattern = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const maximumAuditActionLength = 128;
const auditScanBatchSize = 500;

type AuditOverviewAggregateRow = {
  date: string;
  result: 'success' | 'failed';
  resourceType: AuditEventRecord['resourceType'];
  total: bigint | number;
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async listEvents(
    filters: AuditEventFilters = {},
    options: { snapshotAt?: Date } = {},
  ): Promise<AuditEventPage> {
    this.validateFilters(filters);
    const limit = clampAuditLimit(filters.limit);
    const offset = clampAuditOffset(filters.offset);
    const scope = this.resolveScope(filters);
    const snapshotAt = options.snapshotAt ?? new Date();
    const generatedAt = snapshotAt.toISOString();
    const actionFilter = this.resolveActionFilter(
      filters.action,
      filters.resourceType,
    );
    if (actionFilter === null) {
      return this.emptyPage(scope, generatedAt, limit, offset);
    }

    const where = this.buildWhere(filters, scope, actionFilter, snapshotAt);
    const facetWhere = this.buildWhere(
      {
        ...filters,
        action: undefined,
        actor: undefined,
        resourceType: undefined,
      },
      scope,
      undefined,
      snapshotAt,
    );
    const orderBy = this.resolveOrderBy(filters);
    const canUseSqlPagination =
      !filters.riskLevel &&
      !filters.query?.trim() &&
      !filters.ipAddress?.trim() &&
      typeof this.prisma.auditEvent.count === 'function' &&
      typeof this.prisma.auditEvent.groupBy === 'function' &&
      typeof this.prisma.$queryRaw === 'function' &&
      typeof this.prisma.isSqlite === 'function';

    if (canUseSqlPagination) {
      if (filters.result) {
        const createdFrom = this.parseDate(
          filters.createdFrom,
          'createdFrom',
          false,
        );
        const createdTo = this.parseDate(filters.createdTo, 'createdTo', true);
        const effectiveCreatedTo =
          !createdTo || snapshotAt < createdTo ? snapshotAt : createdTo;
        const [rawRows, actorGroups, actionGroups, rawSummary] =
          await Promise.all([
            queryAuditPagedRowsByResult(this.prisma, {
              actionFilter,
              createdFrom,
              effectiveCreatedTo,
              filters,
              limit,
              offset,
              result: filters.result,
              scope,
            }),
            this.prisma.auditEvent.groupBy({
              by: ['actor'],
              where: facetWhere,
            }),
            this.prisma.auditEvent.groupBy({
              by: ['action'],
              where: facetWhere,
            }),
            this.queryResultSummary(filters, scope, actionFilter, snapshotAt),
          ]);
        const summary =
          filters.result === 'failed'
            ? { failed: rawSummary.failed, success: 0 }
            : { failed: 0, success: rawSummary.success };
        const total =
          filters.result === 'failed' ? rawSummary.failed : rawSummary.success;
        return {
          items: rawRows.map((row) => this.mapRawRow(row)),
          total,
          limit,
          offset,
          facets: {
            actors: actorGroups
              .map((row) => row.actor as AuditEventRecord['actor'])
              .sort(),
            actions: actionGroups.map((row) => row.action).sort(),
          },
          summary,
          scope,
          generatedAt,
        };
      }
      const [total, pageRows, actorGroups, actionGroups, summary] =
        await Promise.all([
          this.prisma.auditEvent.count({ where }),
          this.prisma.auditEvent.findMany({
            where,
            orderBy,
            skip: offset,
            take: limit,
          }),
          this.prisma.auditEvent.groupBy({
            by: ['actor'],
            where: facetWhere,
          }),
          this.prisma.auditEvent.groupBy({
            by: ['action'],
            where: facetWhere,
          }),
          this.queryResultSummary(filters, scope, actionFilter, snapshotAt),
        ]);
      return {
        items: pageRows.map((row) => this.mapRow(row)),
        total,
        limit,
        offset,
        facets: {
          actors: actorGroups
            .map((row) => row.actor as AuditEventRecord['actor'])
            .sort(),
          actions: actionGroups.map((row) => row.action).sort(),
        },
        summary,
        scope,
        generatedAt,
      };
    }

    const items: AuditEventRecord[] = [];
    const actors = new Set<AuditEventRecord['actor']>();
    const actions = new Set<string>();
    let success = 0;
    let failed = 0;
    let total = 0;
    let cursor: AuditEvent | undefined;

    while (true) {
      const rows = await this.prisma.auditEvent.findMany({
        where: cursor
          ? { AND: [where, this.resolveKeysetWhere(cursor, filters)] }
          : where,
        orderBy,
        take: auditScanBatchSize,
      });
      for (const row of rows) {
        const event = this.mapRow(row);
        if (!this.matchesServiceFilters(event, filters)) continue;
        actors.add(event.actor);
        actions.add(event.action);
        if (event.result === 'failed') failed += 1;
        else success += 1;
        if (total >= offset && items.length < limit) items.push(event);
        total += 1;
      }
      if (rows.length < auditScanBatchSize) break;
      cursor = rows.at(-1);
    }

    let facetActors = [...actors].sort();
    let facetActions = [...actions].sort();
    if (typeof this.prisma.auditEvent.groupBy === 'function') {
      const [actorGroups, actionGroups] = await Promise.all([
        this.prisma.auditEvent.groupBy({
          by: ['actor'],
          where: facetWhere,
        }),
        this.prisma.auditEvent.groupBy({
          by: ['action'],
          where: facetWhere,
        }),
      ]);
      facetActors = actorGroups
        .map((row) => row.actor as AuditEventRecord['actor'])
        .sort();
      facetActions = actionGroups.map((row) => row.action).sort();
    }

    return {
      items,
      total,
      limit,
      offset,
      facets: {
        actors: facetActors,
        actions: facetActions,
      },
      summary: { success, failed },
      scope,
      generatedAt,
    };
  }

  async exportEvents(
    filters: AuditEventFilters = {},
    format: AuditExportFormat = 'csv',
  ): Promise<{ body: string; contentType: string; filename: string }> {
    if (format !== 'csv' && format !== 'json') {
      throw new BadRequestException('format has an unsupported value');
    }
    const maxExportRows = 5000;
    const batchSize = 500;
    const exportedItems: AuditEventRecord[] = [];
    let offset = 0;
    let total = 0;
    let scope: AuditScope = { kind: 'all' };
    const exportSnapshotAt = new Date();
    let generatedAt = exportSnapshotAt.toISOString();

    while (exportedItems.length < maxExportRows) {
      const remaining = maxExportRows - exportedItems.length;
      const page = await this.listEvents(
        {
          ...filters,
          limit: Math.min(batchSize, remaining),
          offset,
        },
        { snapshotAt: exportSnapshotAt },
      );
      total = page.total;
      scope = page.scope;
      generatedAt = page.generatedAt;
      if (page.items.length === 0) break;
      exportedItems.push(
        ...page.items.map((item) => sanitizeExportAuditRecord(item)),
      );
      offset += page.items.length;
      if (
        offset >= page.total ||
        page.items.length < Math.min(batchSize, remaining)
      ) {
        break;
      }
    }

    const dateStamp = generatedAt.slice(0, 10);
    if (format === 'json') {
      return {
        body: JSON.stringify(
          {
            exportedAt: generatedAt,
            exportedCount: exportedItems.length,
            total,
            truncated: total > exportedItems.length,
            scope,
            items: exportedItems,
          },
          null,
          2,
        ),
        contentType: 'application/json; charset=utf-8',
        filename: `icedr-audit-${dateStamp}.json`,
      };
    }

    return {
      body: formatAuditEventsCsv(exportedItems),
      contentType: 'text/csv; charset=utf-8',
      filename: `icedr-audit-${dateStamp}.csv`,
    };
  }

  async getOverviewMetrics(
    filters: AuditEventFilters,
  ): Promise<AuditOverviewMetrics> {
    this.validateFilters(filters);
    const scope = this.resolveScope(filters);
    const createdFrom = this.parseDate(
      filters.createdFrom,
      'createdFrom',
      false,
    );
    const createdTo = this.parseDate(filters.createdTo, 'createdTo', true);
    if (!createdFrom || !createdTo) {
      throw new BadRequestException(
        'createdFrom and createdTo are required for overview metrics',
      );
    }
    if (createdFrom > createdTo) {
      throw new BadRequestException('createdFrom must not be after createdTo');
    }

    const [aggregateRows, riskRows] = await Promise.all([
      this.queryOverviewAggregates(scope, createdFrom, createdTo),
      this.queryRecentRiskEvents(scope, createdFrom, createdTo),
    ]);
    const daily = new Map<string, { total: number; failed: number }>();
    const resources = new Map<AuditEventRecord['resourceType'], number>();
    let total = 0;
    let failed = 0;
    for (const row of aggregateRows) {
      const count = Number(row.total);
      total += count;
      if (row.result === 'failed') failed += count;
      const day = daily.get(row.date) ?? { total: 0, failed: 0 };
      day.total += count;
      if (row.result === 'failed') day.failed += count;
      daily.set(row.date, day);
      resources.set(
        row.resourceType,
        (resources.get(row.resourceType) ?? 0) + count,
      );
    }

    return {
      total,
      failed,
      dailyTrend: [...daily.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, counts]) => ({ date, ...counts })),
      resourceDistribution: [...resources.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([resourceType, resourceTotal]) => ({
          resourceType,
          total: resourceTotal,
        })),
      recentRiskEvents: riskRows.map((row) => this.mapRawRow(row)),
    };
  }

  private async queryResultSummary(
    filters: AuditEventFilters,
    scope: AuditScope,
    actionFilter: Prisma.StringFilter | string | undefined,
    snapshotAt: Date,
  ): Promise<{ failed: number; success: number }> {
    const createdFrom = this.parseDate(
      filters.createdFrom,
      'createdFrom',
      false,
    );
    const createdTo = this.parseDate(filters.createdTo, 'createdTo', true);
    const effectiveCreatedTo =
      !createdTo || snapshotAt < createdTo ? snapshotAt : createdTo;
    const workspaceId = scope.kind === 'workspace' ? scope.workspaceId : null;
    const exactAction = typeof actionFilter === 'string' ? actionFilter : null;
    const isSystemResource =
      filters.resourceType === 'system' && exactAction === null;
    const actionPrefix =
      actionFilter &&
      typeof actionFilter === 'object' &&
      typeof actionFilter.startsWith === 'string'
        ? actionFilter.startsWith
        : null;
    const shareToken = filters.shareToken?.trim() || null;
    const nodeId = filters.nodeId?.trim() || null;
    const actor = filters.actor ?? null;

    const rows = this.prisma.isSqlite()
      ? await this.prisma.$queryRaw<
          Array<{ result: 'failed' | 'success'; total: bigint | number }>
        >`
          select
            case
              when lower(trim(case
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
              then 'failed'
              else 'success'
            end as result,
            count(*) as total
          from audit_events
          where (${createdFrom === null || createdFrom === undefined} or created_at >= ${createdFrom ?? new Date(0)})
            and created_at <= ${effectiveCreatedTo}
            and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
            and (${scope.kind !== 'system'} or workspace_id is null)
            and (${exactAction === null} or action = ${exactAction ?? ''})
            and (${actionPrefix === null} or action glob ${`${actionPrefix ?? ''}*`})
            and (${!isSystemResource} or (not (action glob 'file.*') and not (action glob 'share.*') and not (action glob 'transfer.*')))
            and (${shareToken === null} or share_token = ${shareToken ?? ''})
            and (${nodeId === null} or node_id = ${nodeId ?? ''})
            and (${actor === null} or actor = ${actor ?? ''})
          group by result
        `
      : await this.prisma.$queryRaw<
          Array<{ result: 'failed' | 'success'; total: bigint | number }>
        >`
          select
            case
              when lower(btrim(case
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
              then 'failed'
              else 'success'
            end as result,
            count(*)::bigint as total
          from audit_events
          where (${createdFrom === null || createdFrom === undefined} or created_at >= ${createdFrom ?? new Date(0)})
            and created_at <= ${effectiveCreatedTo}
            and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
            and (${scope.kind !== 'system'} or workspace_id is null)
            and (${exactAction === null} or action = ${exactAction ?? ''})
            and (${actionPrefix === null} or action like ${`${actionPrefix ?? ''}%`})
            and (${!isSystemResource} or (action not like 'file.%' and action not like 'share.%' and action not like 'transfer.%'))
            and (${shareToken === null} or share_token = ${shareToken ?? ''})
            and (${nodeId === null} or node_id = ${nodeId ?? ''})
            and (${actor === null} or actor = ${actor ?? ''})
          group by result
        `;

    let failed = 0;
    let success = 0;
    for (const row of rows) {
      if (row.result === 'failed') failed += Number(row.total);
      else success += Number(row.total);
    }
    return { failed, success };
  }

  private queryOverviewAggregates(
    scope: AuditScope,
    createdFrom: Date,
    createdTo: Date,
  ) {
    const workspaceId = scope.kind === 'workspace' ? scope.workspaceId : null;
    if (this.prisma.isSqlite()) {
      return this.prisma.$queryRaw<AuditOverviewAggregateRow[]>`
        select
          date,
          result,
          resource_type as resourceType,
          count(*) as total
        from (
          select
            substr(created_at, 1, 10) as date,
            case
              when lower(trim(case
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
              then 'failed'
              else 'success'
            end as result,
            case
              when action glob 'file.*' then 'file'
              when action glob 'share.*' then 'share'
              when action glob 'transfer.*' then 'transfer'
              else 'system'
            end as resource_type
          from audit_events
          where created_at >= ${createdFrom}
            and created_at <= ${createdTo}
            and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
            and (${scope.kind !== 'system'} or workspace_id is null)
        ) classified
        group by date, result, resource_type
      `;
    }

    return this.prisma.$queryRaw<AuditOverviewAggregateRow[]>`
      select
        date,
        result,
        resource_type as "resourceType",
        count(*)::bigint as total
      from (
        select
          to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as date,
          case
            when lower(btrim(case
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
            then 'failed'
            else 'success'
          end as result,
          case
            when action like 'file.%' then 'file'
            when action like 'share.%' then 'share'
            when action like 'transfer.%' then 'transfer'
            else 'system'
          end as resource_type
        from audit_events
        where created_at >= ${createdFrom}
          and created_at <= ${createdTo}
          and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
          and (${scope.kind !== 'system'} or workspace_id is null)
      ) classified
      group by date, result, resource_type
    `;
  }

  private queryRecentRiskEvents(
    scope: AuditScope,
    createdFrom: Date,
    createdTo: Date,
  ) {
    const workspaceId = scope.kind === 'workspace' ? scope.workspaceId : null;
    if (this.prisma.isSqlite()) {
      return this.prisma.$queryRaw<RawAuditEventRow[]>`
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
        where created_at >= ${createdFrom}
          and created_at <= ${createdTo}
          and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
          and (${scope.kind !== 'system'} or workspace_id is null)
          and (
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
            or action glob '*permanently_deleted'
            or action glob '*trash_cleaned'
            or action glob '*quota_updated'
            or action glob '*policy_updated'
            or action glob '*share.revoked'
          )
        order by created_at desc, id desc
        limit 10
      `;
    }

    return this.prisma.$queryRaw<RawAuditEventRow[]>`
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
      where created_at >= ${createdFrom}
        and created_at <= ${createdTo}
        and (${scope.kind !== 'workspace'} or workspace_id = ${workspaceId})
        and (${scope.kind !== 'system'} or workspace_id is null)
        and (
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
          or action ~ '(permanently_deleted|trash_cleaned|quota_updated|policy_updated)$'
          or action like '%share.revoked'
        )
      order by created_at desc, id desc
      limit 10
    `;
  }

  private buildWhere(
    filters: AuditEventFilters,
    scope: AuditScope,
    actionFilter: Prisma.StringFilter | string | undefined,
    snapshotAt?: Date,
  ): Prisma.AuditEventWhereInput {
    const where: Prisma.AuditEventWhereInput = {};
    if (actionFilter !== undefined) where.action = actionFilter;
    else if (filters.resourceType === 'system') {
      where.AND = [
        { NOT: { action: { startsWith: 'file.' } } },
        { NOT: { action: { startsWith: 'share.' } } },
        { NOT: { action: { startsWith: 'transfer.' } } },
      ];
    }
    if (scope.kind === 'workspace') where.workspaceId = scope.workspaceId;
    if (scope.kind === 'system') where.workspaceId = null;
    const shareToken = filters.shareToken?.trim();
    const nodeId = filters.nodeId?.trim();
    if (shareToken) where.shareToken = shareToken;
    if (nodeId) where.nodeId = nodeId;
    if (filters.actor) where.actor = filters.actor;

    const createdFrom = this.parseDate(
      filters.createdFrom,
      'createdFrom',
      false,
    );
    const createdTo = this.parseDate(filters.createdTo, 'createdTo', true);
    if (createdFrom && createdTo && createdFrom > createdTo) {
      throw new BadRequestException('createdFrom must not be after createdTo');
    }
    const effectiveCreatedTo =
      snapshotAt && (!createdTo || snapshotAt < createdTo)
        ? snapshotAt
        : createdTo;
    if (createdFrom || effectiveCreatedTo) {
      where.createdAt = {
        ...(createdFrom ? { gte: createdFrom } : {}),
        ...(effectiveCreatedTo ? { lte: effectiveCreatedTo } : {}),
      };
    }
    return where;
  }

  private resolveScope(filters: AuditEventFilters): AuditScope {
    const workspaceId = filters.workspaceId?.trim();
    if (workspaceId && filters.scope && filters.scope !== 'workspace') {
      throw new BadRequestException(
        'workspaceId can only be combined with workspace scope',
      );
    }
    if (filters.scope === 'workspace' && !workspaceId) {
      throw new BadRequestException(
        'workspaceId is required for workspace scope',
      );
    }
    if (workspaceId) return { kind: 'workspace', workspaceId };
    if (filters.scope === 'system') return { kind: 'system' };
    return { kind: 'all' };
  }

  private parseDate(
    value: string | undefined,
    field: string,
    endOfDay = false,
  ) {
    return parseRfc3339Date(value, field, { endOfDay });
  }

  private resolveOrderBy(
    filters: AuditEventFilters,
  ): Prisma.AuditEventOrderByWithRelationInput[] {
    const sortBy = ['createdAt', 'action', 'actor'].includes(
      filters.sortBy ?? '',
    )
      ? (filters.sortBy ?? 'createdAt')
      : 'createdAt';
    const direction = filters.sortDirection === 'asc' ? 'asc' : 'desc';
    const primary = {
      [sortBy]: direction,
    } as Prisma.AuditEventOrderByWithRelationInput;
    if (sortBy === 'createdAt') return [primary, { id: direction }];
    return [primary, { createdAt: 'desc' }, { id: 'desc' }];
  }

  private resolveKeysetWhere(
    cursor: AuditEvent,
    filters: AuditEventFilters,
  ): Prisma.AuditEventWhereInput {
    const sortBy = filters.sortBy ?? 'createdAt';
    const direction = filters.sortDirection === 'asc' ? 'asc' : 'desc';
    if (sortBy === 'createdAt') {
      const comparison = direction === 'asc' ? 'gt' : 'lt';
      return {
        OR: [
          { createdAt: { [comparison]: cursor.createdAt } },
          {
            createdAt: cursor.createdAt,
            id: { [comparison]: cursor.id },
          },
        ],
      };
    }

    const value = sortBy === 'action' ? cursor.action : cursor.actor;
    const comparison = direction === 'asc' ? 'gt' : 'lt';
    const primaryAfter = {
      [sortBy]: { [comparison]: value },
    } as Prisma.AuditEventWhereInput;
    const primaryEqual = { [sortBy]: value } as Prisma.AuditEventWhereInput;
    return {
      OR: [
        primaryAfter,
        { ...primaryEqual, createdAt: { lt: cursor.createdAt } },
        {
          ...primaryEqual,
          createdAt: cursor.createdAt,
          id: { lt: cursor.id },
        },
      ],
    };
  }

  private resolveActionFilter(
    action?: string,
    resourceType?: AuditEventFilters['resourceType'],
  ): Prisma.StringFilter | string | null | undefined {
    if (action) {
      return !resourceType || resolveAuditResourceType(action) === resourceType
        ? action
        : null;
    }
    if (
      resourceType === 'file' ||
      resourceType === 'share' ||
      resourceType === 'transfer'
    ) {
      return { startsWith: `${resourceType}.` };
    }
    return undefined;
  }

  private validateFilters(filters: AuditEventFilters) {
    for (const [field, value] of Object.entries({
      workspaceId: filters.workspaceId,
      shareToken: filters.shareToken,
      nodeId: filters.nodeId,
      action: filters.action,
      ipAddress: filters.ipAddress,
      query: filters.query,
      createdFrom: filters.createdFrom,
      createdTo: filters.createdTo,
    })) {
      if (value !== undefined && typeof value !== 'string') {
        throw new BadRequestException(`${field} must be a string`);
      }
    }
    this.assertEnum('scope', filters.scope, ['all', 'system', 'workspace']);
    this.assertEnum('actor', filters.actor, [
      'workspace',
      'account',
      'visitor',
      'system',
    ]);
    this.assertEnum('result', filters.result, ['success', 'failed']);
    this.assertEnum('riskLevel', filters.riskLevel, ['high', 'normal']);
    this.assertEnum('resourceType', filters.resourceType, [
      'file',
      'share',
      'transfer',
      'system',
    ]);
    this.assertEnum('sortBy', filters.sortBy, ['createdAt', 'action', 'actor']);
    this.assertEnum('sortDirection', filters.sortDirection, ['asc', 'desc']);
    if (
      filters.action &&
      (filters.action.length > maximumAuditActionLength ||
        !auditActionPattern.test(filters.action))
    ) {
      throw new BadRequestException('action has an unsupported value');
    }
    if (filters.limit !== undefined && !Number.isFinite(filters.limit)) {
      throw new BadRequestException('limit must be a finite number');
    }
    if (filters.offset !== undefined && !Number.isFinite(filters.offset)) {
      throw new BadRequestException('offset must be a finite number');
    }
  }

  private assertEnum(
    field: string,
    value: unknown,
    allowedValues: readonly string[],
  ) {
    if (
      value === undefined ||
      (typeof value === 'string' && allowedValues.includes(value))
    ) {
      return;
    }
    throw new BadRequestException(`${field} has an unsupported value`);
  }

  private matchesServiceFilters(
    event: AuditEventRecord,
    filters: AuditEventFilters,
  ) {
    if (filters.result && event.result !== filters.result) return false;
    if (filters.riskLevel && event.riskLevel !== filters.riskLevel) {
      return false;
    }
    if (filters.resourceType && event.resourceType !== filters.resourceType) {
      return false;
    }
    const ipAddress = filters.ipAddress?.trim().toLowerCase();
    if (ipAddress && !event.ipAddress?.toLowerCase().includes(ipAddress)) {
      return false;
    }
    const query = filters.query?.trim().toLowerCase();
    if (!query) return true;
    return this.collectSearchValues(event).some((value) =>
      value.toLowerCase().includes(query),
    );
  }

  private collectSearchValues(event: AuditEventRecord) {
    const values: string[] = [
      event.id,
      event.action,
      event.actor,
      event.target,
      event.createdAt,
      event.result,
      event.resourceType,
    ];
    for (const value of [
      event.workspaceId,
      event.shareToken,
      event.nodeId,
      event.actorDisplayName,
      event.actorEmail,
      event.actorUserId,
      event.ipAddress,
    ]) {
      if (value) values.push(value);
    }
    this.appendMetadataValues(event.metadata, values);
    return values;
  }

  private appendMetadataValues(value: unknown, values: string[]) {
    if (value === null || value === undefined) return;
    if (typeof value === 'object') {
      if (Array.isArray(value)) {
        value.forEach((item) => this.appendMetadataValues(item, values));
      } else {
        Object.entries(value as Record<string, unknown>).forEach(
          ([key, item]) => {
            values.push(key);
            this.appendMetadataValues(item, values);
          },
        );
      }
      return;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint'
    ) {
      values.push(String(value));
    }
  }

  private mapRow(row: AuditEvent): AuditEventRecord {
    const metadata = this.parseMetadata(row.metadata);
    const result = resolveAuditResult(row.action, metadata);
    return {
      id: row.id,
      action: row.action,
      actor: row.actor as AuditEventRecord['actor'],
      target: row.target,
      workspaceId: row.workspaceId,
      shareToken: row.shareToken,
      nodeId: row.nodeId,
      metadata,
      createdAt: row.createdAt.toISOString(),
      actorDisplayName: this.readMetadataString(metadata, [
        'actorDisplayName',
        'actorName',
        'displayName',
      ]),
      actorEmail: this.readMetadataString(metadata, ['actorEmail', 'email']),
      actorUserId: this.readMetadataString(metadata, ['actorUserId', 'userId']),
      ipAddress: this.readMetadataString(metadata, [
        'ipAddress',
        'ip',
        'requestIp',
      ]),
      resourceType: resolveAuditResourceType(row.action),
      result,
      riskLevel: resolveAuditRiskLevel(row.action, result, metadata),
    };
  }

  private mapRawRow(row: RawAuditEventRow): AuditEventRecord {
    const createdAt =
      row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    return this.mapRow({ ...row, createdAt });
  }

  private readMetadataString(
    metadata: Record<string, unknown>,
    keys: string[],
  ) {
    for (const key of keys) {
      const value = metadata[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
  }

  private parseMetadata(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
    return {};
  }

  private emptyPage(
    scope: AuditScope,
    generatedAt: string,
    limit: number,
    offset: number,
  ): AuditEventPage {
    return {
      items: [],
      total: 0,
      limit,
      offset,
      facets: { actors: [], actions: [] },
      summary: { success: 0, failed: 0 },
      scope,
      generatedAt,
    };
  }
}

function maskAuditShareToken(token: string | null): string | null {
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function sanitizeAuditMetadataValue(
  key: string,
  value: unknown,
  rawShareToken: string | null,
): unknown {
  if (/(?:secret|password|authorization|cookie|claimtoken)/i.test(key)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    if (rawShareToken && value === rawShareToken) {
      return maskAuditShareToken(rawShareToken) ?? '••••';
    }
    if (/^(?:shareToken|token)$/i.test(key)) {
      return maskAuditShareToken(value) ?? '••••';
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (/^(?:shareTokens|tokens)$/i.test(key)) {
      return value.map((entry) =>
        typeof entry === 'string'
          ? (maskAuditShareToken(entry) ?? '••••')
          : sanitizeAuditMetadataValue(key, entry, rawShareToken),
      );
    }
    return value.map((entry) =>
      sanitizeAuditMetadataValue(key, entry, rawShareToken),
    );
  }
  if (value && typeof value === 'object') {
    return sanitizeAuditMetadataObject(
      value as Record<string, unknown>,
      rawShareToken,
    );
  }
  return value;
}

function sanitizeAuditMetadataObject(
  metadata: Record<string, unknown>,
  rawShareToken: string | null,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [
      key,
      sanitizeAuditMetadataValue(key, value, rawShareToken),
    ]),
  );
}

function sanitizeExportAuditRecord(item: AuditEventRecord): AuditEventRecord {
  const maskedToken = maskAuditShareToken(item.shareToken);
  const target =
    item.shareToken && item.target === item.shareToken
      ? (maskedToken ?? '••••')
      : item.target;
  return {
    ...item,
    metadata: sanitizeAuditMetadataObject(item.metadata ?? {}, item.shareToken),
    shareToken: maskedToken,
    target,
  };
}

const csvColumns = [
  'id',
  'createdAt',
  'actor',
  'actorDisplayName',
  'actorEmail',
  'actorUserId',
  'action',
  'resourceType',
  'result',
  'riskLevel',
  'workspaceId',
  'target',
  'nodeId',
  'shareToken',
  'ipAddress',
  'userAgent',
  'failureReason',
  'metadata',
] as const;

function formatAuditEventsCsv(items: AuditEventRecord[]): string {
  const header = csvColumns.join(',');
  const lines = items.map((item) => {
    const userAgent = readRecordString(item.metadata, ['userAgent', 'ua']);
    const failureReason =
      item.result === 'failed'
        ? readRecordString(item.metadata, [
            'reason',
            'errorCode',
            'failureCode',
            'message',
            'resultMessage',
          ])
        : '';
    const cells = [
      item.id,
      item.createdAt,
      item.actor,
      item.actorDisplayName ?? '',
      item.actorEmail ?? '',
      item.actorUserId ?? '',
      item.action,
      item.resourceType,
      item.result,
      item.riskLevel ?? 'normal',
      item.workspaceId ?? '',
      item.target,
      item.nodeId ?? '',
      item.shareToken ?? '',
      item.ipAddress ?? '',
      userAgent,
      failureReason,
      JSON.stringify(item.metadata ?? {}),
    ];
    return cells.map(escapeCsvCell).join(',');
  });
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

function readRecordString(
  metadata: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function escapeCsvCell(raw: string): string {
  const safeValue = /^[\t\r\n ]*[=+\-@]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safeValue)) {
    return `"${safeValue.replace(/"/g, '""')}"`;
  }
  return safeValue;
}
