import { randomBytes } from 'crypto';
import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { UpdateWorkspaceShareSettingsDto } from './share-settings.dto';
import { WorkspaceShareSettingsRepository } from './workspace-share-settings.repository';
import { WorkspacesRepository } from './workspaces.repository';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly shareSettingsRepository: WorkspaceShareSettingsRepository,
    @Optional() private readonly workspacesRepository?: WorkspacesRepository,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  listWorkspaces() {
    return this.workspacesRepository?.list() ?? Promise.resolve([]);
  }

  getShareSettings(workspaceId: string) {
    return this.shareSettingsRepository.get(workspaceId);
  }

  async updateShareSettings(
    workspaceId: string,
    dto: UpdateWorkspaceShareSettingsDto,
    actorUserId?: string,
  ) {
    const saved = await this.shareSettingsRepository.upsert(workspaceId, dto);
    if (
      this.prisma?.auditEvent &&
      typeof this.prisma.auditEvent.create === 'function'
    ) {
      try {
        await this.prisma.auditEvent.create({
          data: {
            id: `audit_${randomBytes(12).toString('base64url')}`,
            action: 'system.share_policy_updated',
            actor: actorUserId ? 'account' : 'workspace',
            target: workspaceId,
            workspaceId,
            metadata: {
              ...(actorUserId ? { actorUserId } : {}),
              allowPermanent: saved.allowPermanent,
              anonymousAccess: saved.anonymousAccess,
              defaultExpiresDays: saved.defaultExpiresDays,
              emailRule: saved.emailRule,
              maxExpiresDays: saved.maxExpiresDays,
              result: 'success',
            },
          },
        });
      } catch {
        // Non-fatal audit logging failure
      }
    }
    return saved;
  }

  validateShareSettings(
    workspaceId: string,
    dto: UpdateWorkspaceShareSettingsDto,
  ) {
    return this.shareSettingsRepository.validateUpdate(workspaceId, dto);
  }
}
