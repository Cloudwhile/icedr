import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createAuditEvent } from '../logs/audit-events';
import { PrismaService } from '../../database/prisma.service';
import {
  Prisma,
  type ShareDownloadIntent,
} from '../../generated/prisma/client';
import {
  matchesShareVisitorFingerprint,
  type ShareVisitorFingerprint,
} from './share-visitor-fingerprint';
import {
  mapShareDownloadIntentRecord,
  type ShareDownloadIntentRecord,
} from './shares.repository';
import {
  defaultShareAuditPrivacyPolicy,
  maskShareToken,
  parseShareAuditPrivacyPolicy,
  sanitizeShareAuditMetadata,
} from './share-audit-privacy';
import { isShareExpired } from './share-download-policy';
import { retryPrismaSerializableTransaction } from '../../common/database/serializable-transaction-retry';

type DownloadStartedMetadataFactory = (
  downloadCount: number,
) => Record<string, unknown> | null;

export type CommitShareDownloadIntentInput = {
  claimToken: string;
  countPreviewTowardQuota?: boolean;
  downloadId: string;
  metadataForDownloadCount: DownloadStartedMetadataFactory;
  nodeId: string;
  shareToken: string;
  visitor?: ShareVisitorFingerprint;
};

export type CommitShareDownloadIntentResult =
  | { status: 'committed'; intent: ShareDownloadIntentRecord }
  | { status: 'download-limit-reached' }
  | { status: 'intent-unavailable' }
  | { status: 'share-expired' }
  | { status: 'share-missing' }
  | { status: 'share-revoked' };

@Injectable()
export class ShareDownloadCommitRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async commit(
    input: CommitShareDownloadIntentInput,
  ): Promise<CommitShareDownloadIntentResult> {
    return this.runSerializableTransaction(async (tx) => {
      const now = new Date();
      const share = await tx.shareLink.findUnique({
        where: { token: input.shareToken },
        select: {
          createdAt: true,
          expiresDays: true,
          policySnapshot: true,
          revokedAt: true,
          workspaceId: true,
        },
      });
      if (!share) return { status: 'share-missing' };
      if (share.revokedAt) return { status: 'share-revoked' };
      const parsedPolicy =
        typeof share.policySnapshot === 'string'
          ? (JSON.parse(share.policySnapshot) as {
              expiresAt?: string | null;
              expiresUnit?: string;
              expiresValue?: number;
            })
          : ((share.policySnapshot as
              | {
                  expiresAt?: string | null;
                  expiresUnit?: string;
                  expiresValue?: number;
                }
              | null
              | undefined) ?? null);
      if (
        isShareExpired(
          {
            createdAt: share.createdAt,
            expiresDays: share.expiresDays,
            policy: parsedPolicy as {
              expiresAt?: string | null;
              expiresUnit?: 'hours' | 'days';
              expiresValue?: number;
            } | null,
          },
          now.getTime(),
        )
      ) {
        return { status: 'share-expired' };
      }

      const intent = await tx.shareDownloadIntent.findUnique({
        where: { id: input.downloadId },
      });
      if (!this.isUsableIntent(intent, input, now)) {
        return { status: 'intent-unavailable' };
      }

      let auditMetadata: Record<string, unknown> | null = null;
      const shouldCountTransfer =
        intent.purpose === 'download' ||
        (Boolean(input.countPreviewTowardQuota) &&
          intent.purpose === 'preview' &&
          intent.useCount === 0);
      if (shouldCountTransfer) {
        const downloadCount = await tx.auditEvent.count({
          where: {
            action: 'share.download_started',
            shareToken: input.shareToken,
          },
        });
        auditMetadata = input.metadataForDownloadCount(downloadCount);
        if (!auditMetadata) return { status: 'download-limit-reached' };
      }

      const consumedAt = intent.purpose === 'download' ? now : null;
      const useLimit = this.getUseLimit(intent.purpose);
      const claimed = await tx.shareDownloadIntent.updateMany({
        where: {
          id: intent.id,
          shareToken: input.shareToken,
          nodeId: input.nodeId,
          ...(intent.purpose === 'download'
            ? { claimToken: input.claimToken, consumedAt: null }
            : {}),
          expiresAt: { gt: now },
          useCount: { lt: useLimit },
        },
        data: {
          claimToken: null,
          claimedAt: null,
          consumedAt: consumedAt ?? undefined,
          failureCode: null,
          updatedAt: now,
          useCount: { increment: 1 },
        },
      });
      if (claimed.count !== 1) return { status: 'intent-unavailable' };

      if (auditMetadata) {
        const privacy =
          tx.workspaceShareSetting &&
          typeof tx.workspaceShareSetting.findUnique === 'function'
            ? parseShareAuditPrivacyPolicy(
                (
                  await tx.workspaceShareSetting.findUnique({
                    where: { workspaceId: share.workspaceId },
                    select: { auditSettings: true },
                  })
                )?.auditSettings,
              )
            : defaultShareAuditPrivacyPolicy;
        const requiresQuotaCounter = Boolean(input.countPreviewTowardQuota);
        if (privacy.downloads || requiresQuotaCounter) {
          const sanitizedMetadata = privacy.downloads
            ? sanitizeShareAuditMetadata(auditMetadata, privacy)
            : {
                nodeId:
                  typeof auditMetadata.nodeId === 'string'
                    ? auditMetadata.nodeId
                    : input.nodeId,
                quotaOnly: true,
              };
          const event = createAuditEvent({
            action: 'share.download_started',
            actor:
              auditMetadata.identityType === 'ica' ||
              typeof auditMetadata.actorUserId === 'string'
                ? 'account'
                : 'visitor',
            target: maskShareToken(input.shareToken),
            workspaceId: share.workspaceId,
            shareToken: input.shareToken,
            nodeId:
              typeof sanitizedMetadata.nodeId === 'string'
                ? sanitizedMetadata.nodeId
                : input.nodeId,
            metadata: { source: 'shares-service', ...sanitizedMetadata },
          });
          await tx.auditEvent.create({
            data: {
              id: event.id,
              action: event.action,
              actor: event.actor,
              target: event.target,
              workspaceId: event.workspaceId,
              shareToken: event.shareToken,
              nodeId: event.nodeId,
              metadata: event.metadata as Prisma.InputJsonValue,
              createdAt: new Date(event.createdAt),
            },
          });
        }
      }

      return {
        status: 'committed',
        intent: this.mapIntent({
          ...intent,
          claimToken: null,
          claimedAt: null,
          consumedAt,
          failureCode: null,
          updatedAt: now,
          useCount: intent.useCount + 1,
        }),
      };
    });
  }

  private isUsableIntent(
    intent: ShareDownloadIntent | null,
    input: CommitShareDownloadIntentInput,
    now: Date,
  ): intent is ShareDownloadIntent {
    return Boolean(
      intent &&
      intent.shareToken === input.shareToken &&
      intent.nodeId === input.nodeId &&
      (intent.purpose === 'preview' ||
        intent.claimToken === input.claimToken) &&
      intent.expiresAt.getTime() > now.getTime() &&
      (intent.purpose === 'download' || intent.purpose === 'preview') &&
      !(intent.purpose === 'download' && intent.consumedAt) &&
      intent.useCount < this.getUseLimit(intent.purpose) &&
      matchesShareVisitorFingerprint(this.config, intent, input.visitor),
    );
  }

  private getUseLimit(purpose: string) {
    return purpose === 'preview' ? 64 : 1;
  }

  private mapIntent(intent: ShareDownloadIntent): ShareDownloadIntentRecord {
    return mapShareDownloadIntentRecord(intent);
  }

  private async runSerializableTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return retryPrismaSerializableTransaction(() =>
      this.prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }),
    );
  }
}
