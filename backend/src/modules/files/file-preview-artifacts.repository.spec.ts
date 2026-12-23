import { createPreviewArtifactsRepository as createRepository } from './file-nodes.repository.spec-helpers';

describe('FilePreviewArtifactsRepository', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('stores canonical preview state while preserving the legacy response', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-18T00:01:00.000Z'));
    let capturedData: Record<string, unknown> | undefined;
    const repository = createRepository({
      previewArtifact: {
        create: jest.fn((input: { data: Record<string, unknown> }) => {
          capturedData = input.data;
          return Promise.resolve({
            ...input.data,
            createdAt: new Date('2026-07-18T00:00:00.000Z'),
            updatedAt: new Date('2026-07-18T00:00:00.000Z'),
          });
        }),
      },
    });

    const preview = await repository.createPreviewArtifact(
      {
        id: 'node-1',
        objectKey: 'uploads/node-1.html',
      } as never,
      'failed',
      'download-only',
      'HTML-like files are available for download only',
      {
        actorUserId: 'user-a',
        expiresAt: new Date('2026-07-18T00:05:00.000Z'),
        failureCode: 'PREVIEW_UNSUPPORTED',
      },
    );

    expect(capturedData).toMatchObject({
      actorUserId: 'user-a',
      status: 'failed',
      failureCode: 'PREVIEW_UNSUPPORTED',
    });
    expect(preview).toMatchObject({
      actorUserId: 'user-a',
      status: 'failed',
      legacyPreviewStatus: 'unsupported',
      lifecycle: {
        status: 'failed',
        errorCode: 'PREVIEW_UNSUPPORTED',
        retryable: false,
      },
    });
  });

  it('preserves audio renderMode and storagePolicyId when reading stored preview artifacts', async () => {
    let storedRow: Record<string, unknown> | undefined;
    const repository = createRepository({
      previewArtifact: {
        create: jest.fn((input: { data: Record<string, unknown> }) => {
          storedRow = {
            ...input.data,
            createdAt: new Date('2026-07-18T00:00:00.000Z'),
            updatedAt: new Date('2026-07-18T00:00:00.000Z'),
          };
          return Promise.resolve(storedRow);
        }),
        findUnique: jest.fn(() => Promise.resolve(storedRow ?? null)),
      },
    });

    const created = await repository.createPreviewArtifact(
      {
        id: 'audio-node',
        objectKey: 'uploads/interview.mp3',
        storagePolicyId: 'policy-r2',
      } as never,
      'completed',
      'audio',
    );
    expect(storedRow).toMatchObject({
      previewType: 'audio',
      storagePolicyId: 'policy-r2',
    });
    expect(created.renderMode).toBe('audio');

    const loaded = await repository.findPreviewArtifact(created.previewId);
    expect(loaded).toMatchObject({
      nodeId: 'audio-node',
      previewType: 'audio',
      renderMode: 'audio',
      capability: {
        renderMode: 'audio',
        supported: true,
      },
    });
  });
});
