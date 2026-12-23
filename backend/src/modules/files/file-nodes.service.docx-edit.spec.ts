import {
  BadRequestException,
  ForbiddenException,
  PreconditionFailedException,
} from '@nestjs/common';
import { Readable } from 'stream';
import {
  createFileNodesServiceTestHarness,
  type FileNodesServiceTestHarness,
} from './file-upload-test-harness.helper';

function buildMinimalDocxArchiveBuffer(
  documentBodyText = 'Hello ICEDR',
): Buffer {
  const entries = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        'utf8',
      ),
    },
    {
      name: 'word/document.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${documentBodyText}</w:t></w:r></w:p></w:body></w:document>`,
        'utf8',
      ),
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = entry.content;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe('FileNodesService DOCX binary editing', () => {
  let repository: FileNodesServiceTestHarness['repository'];
  let service: FileNodesServiceTestHarness['service'];
  let storage: FileNodesServiceTestHarness['storage'];

  beforeEach(() => {
    ({ repository, service, storage } = createFileNodesServiceTestHarness());
  });

  it('returns strong ETag metadata for editable DOCX nodes and rejects non-DOCX nodes', async () => {
    const meta = await service.getFileNodeDocumentMeta('roadmap');

    expect(meta.id).toBe('roadmap');
    expect(meta.name).toBe('ICEDR Roadmap.docx');
    expect(meta.etag).toMatch(/^"[0-9a-f]{32}"$/);

    await expect(
      service.getFileNodeDocumentMeta('personal-a', {
        actorRole: 'user',
        actorUserId: 'user-a',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('saves valid OOXML DOCX content, rotates ETag, and records version audit events', async () => {
    const writeObjectStream = jest.fn(() => Promise.resolve());
    const recordAudit = jest.spyOn(repository, 'recordAudit');
    const beforeMeta = await service.getFileNodeDocumentMeta('roadmap');
    const docxPayload = buildMinimalDocxArchiveBuffer('Updated Roadmap v2');
    const replaceContentObject = jest.fn(
      (input: { id: string; objectKey: string; sizeBytes: number }) =>
        Promise.resolve({
          id: input.id,
          workspaceId: 'workspace-default',
          spaceScope: 'workspace' as const,
          parentNodeId: null,
          name: 'ICEDR Roadmap.docx',
          kind: 'doc' as const,
          mimeType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          sizeBytes: input.sizeBytes,
          objectKey: input.objectKey,
          owner: 'Workspace User',
          ownerUserId: null,
          starred: false,
          archivedAt: null,
          archivedBy: null,
          originalParentNodeId: null,
          originalPath: null,
          checksumAlgorithm: null,
          checksumValue: null,
          integrityStatus: 'unknown' as const,
          lastVerifiedAt: null,
          verificationFailureCode: null,
          createdAt: new Date(0).toISOString(),
          updatedAt: '2026-12-24T01:00:00.000Z',
        }),
    );
    Object.assign(storage, { writeObjectStream });
    Object.assign(repository, {
      pruneVersions: jest.fn(() => Promise.resolve([])),
      replaceContentObject,
    });

    const updated = await service.updateFileNodeDocumentContent(
      'roadmap',
      Readable.from(docxPayload),
      {
        actor: 'Editor User',
        actorRole: 'admin',
        actorUserId: 'admin-1',
        expectedEtag: beforeMeta.etag,
      },
    );

    expect(writeObjectStream).toHaveBeenCalledTimes(1);
    const firstWriteCall = (
      writeObjectStream.mock.calls as unknown as Array<
        [{ contentType: string; expectedSizeBytes: number }]
      >
    )[0]?.[0];
    expect(firstWriteCall).toMatchObject({
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      expectedSizeBytes: docxPayload.byteLength,
    });
    expect(updated.id).toBe('roadmap');
    expect(updated.sizeBytes).toBe(docxPayload.byteLength);
    expect(updated.etag).not.toBe(beforeMeta.etag);
    expect(recordAudit.mock.calls.map((call) => call[0])).toEqual(
      expect.arrayContaining(['file.content_updated', 'file.version_created']),
    );
  });

  it('rejects stale If-Match ETags with 412 FILE_CONTENT_CONFLICT', async () => {
    const docxPayload = buildMinimalDocxArchiveBuffer('Conflicting edit');

    await expect(
      service.updateFileNodeDocumentContent(
        'roadmap',
        Readable.from(docxPayload),
        {
          actorRole: 'admin',
          actorUserId: 'admin-1',
          expectedEtag: '"000000000000000000000000"',
        },
      ),
    ).rejects.toBeInstanceOf(PreconditionFailedException);
  });

  it('rejects non-OOXML payloads and enforces workspace node.edit_content RBAC', async () => {
    await expect(
      service.updateFileNodeDocumentContent(
        'roadmap',
        Readable.from(Buffer.from('not-a-valid-zip-or-docx', 'utf8')),
        {
          actorRole: 'admin',
          actorUserId: 'admin-1',
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const docxPayload = buildMinimalDocxArchiveBuffer('Viewer write attempt');
    await expect(
      service.updateFileNodeDocumentContent(
        'roadmap',
        Readable.from(docxPayload),
        {
          actorRole: 'user',
          actorUserId: 'viewer-1',
          workspaceRoles: { 'workspace-default': 'viewer' },
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
