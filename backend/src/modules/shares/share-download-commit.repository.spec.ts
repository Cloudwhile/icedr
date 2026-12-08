import { createHmac } from 'crypto';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import { ShareDownloadCommitRepository } from './share-download-commit.repository';

type AuditCreateInput = {
  data: {
    action: string;
    actor: string;
    shareToken: string | null;
  };
};

type IntentUpdateInput = {
  where: {
    id: string;
    claimToken: string;
    expiresAt: { gt: Date };
    useCount: { lt: number };
  };
  data: {
    claimToken: null;
    claimedAt: null;
    consumedAt?: Date;
    failureCode: null;
    updatedAt: Date;
    useCount: { increment: number };
  };
};

const activeShare = {
  createdAt: new Date(),
  expiresDays: 1,
  revokedAt: null,
  workspaceId: 'workspace-default',
};

function createIntent(overrides: Partial<ReturnType<typeof baseIntent>> = {}) {
  return { ...baseIntent(), ...overrides };
}

function baseIntent() {
  return {
    id: 'dl_test',
    shareToken: 's_token',
    nodeId: 'node-1',
    actorUserId: 'user-1',
    filename: 'file.txt',
    method: 'stream',
    purpose: 'download',
    identityType: 'email',
    email: 'visitor@example.test',
    claimToken: 'claim-good',
    claimedAt: new Date(),
    failureCode: null,
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    useCount: 0,
    requestIpHash: null,
    userAgentHash: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function createRepository(
  tx: ReturnType<typeof createTransactionClient>,
  values: Record<string, unknown> = {},
) {
  const transaction = jest.fn(
    (
      callback: (client: typeof tx) => Promise<unknown>,
      options?: { isolationLevel?: string },
    ) => {
      expect(options).toEqual({ isolationLevel: 'Serializable' });
      return callback(tx);
    },
  );
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  return {
    repository: new ShareDownloadCommitRepository(
      { $transaction: transaction } as unknown as PrismaService,
      config,
    ),
    transaction,
  };
}

function createTransactionClient(intent = createIntent()) {
  return {
    shareLink: {
      findUnique: jest.fn(() => Promise.resolve(activeShare)),
    },
    shareDownloadIntent: {
      findUnique: jest.fn(() => Promise.resolve(intent)),
      updateMany: jest.fn<Promise<{ count: number }>, [IntentUpdateInput]>(() =>
        Promise.resolve({ count: 1 }),
      ),
    },
    auditEvent: {
      count: jest.fn(() => Promise.resolve(0)),
      create: jest.fn<Promise<void>, [AuditCreateInput]>(() =>
        Promise.resolve(),
      ),
    },
  };
}

describe('ShareDownloadCommitRepository', () => {
  it('does not claim an intent when the download quota is reached', async () => {
    const tx = createTransactionClient();
    tx.auditEvent.count.mockResolvedValueOnce(1);
    const { repository } = createRepository(tx);

    await expect(
      repository.commit({
        claimToken: 'claim-good',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        metadataForDownloadCount: () => null,
      }),
    ).resolves.toEqual({ status: 'download-limit-reached' });

    expect(tx.shareDownloadIntent.updateMany).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it('claims the intent and records the download in the same transaction', async () => {
    const tx = createTransactionClient();
    const { repository } = createRepository(tx);

    const result = await repository.commit({
      claimToken: 'claim-good',
      downloadId: 'dl_test',
      shareToken: 's_token',
      nodeId: 'node-1',
      metadataForDownloadCount: () => ({
        identityType: 'ica',
        nodeId: 'node-1',
      }),
    });

    expect(result.status).toBe('committed');
    if (result.status !== 'committed') throw new Error('Commit failed');
    expect(typeof result.intent.consumedAt).toBe('string');
    expect(result.intent.useCount).toBe(1);
    expect(result.intent.lifecycle.status).toBe('completed');

    expect(tx.shareDownloadIntent.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.shareDownloadIntent.updateMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        claimToken: 'claim-good',
        expiresAt: { gt: expect.any(Date) as unknown },
      },
      data: { claimToken: null, claimedAt: null },
    });
    expect(tx.auditEvent.create.mock.calls[0]?.[0].data).toMatchObject({
      action: 'share.download_started',
      actor: 'account',
      shareToken: 's_token',
    });
    expect(
      tx.shareDownloadIntent.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.auditEvent.create.mock.invocationCallOrder[0]);
  });

  it('rejects an incorrect claim token without consuming the intent', async () => {
    const tx = createTransactionClient();
    const { repository } = createRepository(tx);

    await expect(
      repository.commit({
        claimToken: 'claim-wrong',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
      }),
    ).resolves.toEqual({ status: 'intent-unavailable' });

    expect(tx.auditEvent.count).not.toHaveBeenCalled();
    expect(tx.shareDownloadIntent.updateMany).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it('commits after the lease duration when the worker still owns the token', async () => {
    jest.useFakeTimers();
    try {
      const now = new Date('2026-07-18T08:00:00.000Z');
      jest.setSystemTime(now);
      const tx = createTransactionClient(
        createIntent({ claimedAt: new Date(now.getTime() - 60_000) }),
      );
      const { repository } = createRepository(tx);

      await expect(
        repository.commit({
          claimToken: 'claim-good',
          downloadId: 'dl_test',
          shareToken: 's_token',
          nodeId: 'node-1',
          metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
        }),
      ).resolves.toMatchObject({ status: 'committed' });
      expect(tx.shareDownloadIntent.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            claimToken: 'claim-good',
          }) as unknown,
        }) as unknown,
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects a visitor fingerprint mismatch before claiming', async () => {
    const secret = 'share-download-secret';
    const tx = createTransactionClient(
      createIntent({
        userAgentHash: createHmac('sha256', secret)
          .update('Expected Browser')
          .digest('hex'),
      }),
    );
    const { repository } = createRepository(tx, {
      'share.visitorHashSecret': secret,
    });

    await expect(
      repository.commit({
        claimToken: 'claim-good',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        visitor: { userAgent: 'Different Browser' },
        metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
      }),
    ).resolves.toEqual({ status: 'intent-unavailable' });

    expect(tx.auditEvent.count).not.toHaveBeenCalled();
    expect(tx.shareDownloadIntent.updateMany).not.toHaveBeenCalled();
  });

  it('commits the final allowed preview use without a download audit', async () => {
    const tx = createTransactionClient(
      createIntent({ purpose: 'preview', useCount: 63 }),
    );
    const metadataForDownloadCount = jest.fn(() => ({ nodeId: 'node-1' }));
    const { repository } = createRepository(tx);

    await expect(
      repository.commit({
        claimToken: 'claim-good',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        metadataForDownloadCount,
      }),
    ).resolves.toMatchObject({
      status: 'committed',
      intent: { consumedAt: null, useCount: 64 },
    });

    expect(metadataForDownloadCount).not.toHaveBeenCalled();
    expect(tx.auditEvent.count).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
    const update = tx.shareDownloadIntent.updateMany.mock.calls[0]?.[0];
    expect(update?.where).toMatchObject({
      id: 'dl_test',
      useCount: { lt: 64 },
    });
    expect(update?.data).toEqual({
      claimToken: null,
      claimedAt: null,
      consumedAt: undefined,
      failureCode: null,
      updatedAt: expect.any(Date) as unknown,
      useCount: { increment: 1 },
    });
  });

  it('rejects an intent exactly at the expiry boundary', async () => {
    jest.useFakeTimers();
    try {
      const now = new Date('2026-07-18T08:00:00.000Z');
      jest.setSystemTime(now);
      const tx = createTransactionClient(createIntent({ expiresAt: now }));
      const { repository } = createRepository(tx);

      await expect(
        repository.commit({
          claimToken: 'claim-good',
          downloadId: 'dl_test',
          shareToken: 's_token',
          nodeId: 'node-1',
          metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
        }),
      ).resolves.toEqual({ status: 'intent-unavailable' });
      expect(tx.shareDownloadIntent.updateMany).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries a serializable write conflict', async () => {
    const tx = createTransactionClient();
    const { repository, transaction } = createRepository(tx);
    transaction.mockRejectedValueOnce(
      Object.assign(new Error('write conflict'), { code: 'P2034' }),
    );

    await expect(
      repository.commit({
        claimToken: 'claim-good',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
      }),
    ).resolves.toMatchObject({ status: 'committed' });
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('rechecks intent expiry after waiting to retry a conflict', async () => {
    jest.useFakeTimers();
    try {
      const startedAt = new Date(activeShare.createdAt.getTime() + 1_000);
      jest.setSystemTime(startedAt);
      const tx = createTransactionClient(
        createIntent({ expiresAt: new Date(startedAt.getTime() + 1) }),
      );
      const { repository, transaction } = createRepository(tx);
      transaction.mockRejectedValueOnce(
        Object.assign(new Error('write conflict'), { code: 'P2034' }),
      );

      const result = repository.commit({
        claimToken: 'claim-good',
        downloadId: 'dl_test',
        shareToken: 's_token',
        nodeId: 'node-1',
        metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
      });
      await jest.runAllTimersAsync();

      await expect(result).resolves.toEqual({ status: 'intent-unavailable' });
      expect(transaction).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('honors policySnapshot.expiresAt on a renewed share before and after the renewed deadline', async () => {
    jest.useFakeTimers();
    try {
      const renewedShare = {
        createdAt: new Date('2026-07-01T00:00:00.000Z'),
        expiresDays: 2,
        policySnapshot: JSON.stringify({
          expiresAt: '2026-07-10T00:00:00.000Z',
          expiresUnit: 'days',
          expiresValue: 5,
          renewedAt: '2026-07-05T00:00:00.000Z',
        }),
        revokedAt: null,
        workspaceId: 'workspace-default',
      };

      const beforeDeadline = new Date('2026-07-09T12:00:00.000Z');
      jest.setSystemTime(beforeDeadline);
      const txBefore = createTransactionClient(
        createIntent({
          claimedAt: beforeDeadline,
          expiresAt: new Date(beforeDeadline.getTime() + 60_000),
        }),
      );
      txBefore.shareLink.findUnique.mockResolvedValue(renewedShare);
      const { repository: repoBefore } = createRepository(txBefore);

      await expect(
        repoBefore.commit({
          claimToken: 'claim-good',
          downloadId: 'dl_test',
          shareToken: 's_token',
          nodeId: 'node-1',
          metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
        }),
      ).resolves.toMatchObject({ status: 'committed' });

      const afterDeadline = new Date('2026-07-10T00:00:01.000Z');
      jest.setSystemTime(afterDeadline);
      const txAfter = createTransactionClient(
        createIntent({
          claimedAt: afterDeadline,
          expiresAt: new Date(afterDeadline.getTime() + 60_000),
        }),
      );
      txAfter.shareLink.findUnique.mockResolvedValue(renewedShare);
      const { repository: repoAfter } = createRepository(txAfter);

      await expect(
        repoAfter.commit({
          claimToken: 'claim-good',
          downloadId: 'dl_test',
          shareToken: 's_token',
          nodeId: 'node-1',
          metadataForDownloadCount: () => ({ nodeId: 'node-1' }),
        }),
      ).resolves.toEqual({ status: 'share-expired' });
    } finally {
      jest.useRealTimers();
    }
  });
});
