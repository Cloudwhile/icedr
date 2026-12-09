import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  PreconditionFailedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import {
  createReadStream,
  createWriteStream,
  type Dirent,
  promises as fileSystem,
  type Stats,
} from 'fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { dirname, relative, resolve, sep } from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import {
  matchesIfRange,
  RangeNotSatisfiableException,
  resolveObjectByteRange,
} from './object-byte-range';
import { hasUnsafePathSegments } from './storage-object-keys';
import {
  ObjectStorageConnectionSettings,
  StorageSettingsUsageService,
} from './storage-settings-usage.service';
import { StoragePoliciesService } from './storage-policies.service';

export const STORAGE_SIGNER = 'STORAGE_SIGNER';

type Signer = (
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand | UploadPartCommand,
  options: { expiresIn: number },
) => Promise<string>;

export type ObjectStreamResult = {
  acceptRanges: 'bytes';
  contentLength: number;
  contentRange: string | null;
  contentType: string;
  etag: string | null;
  lastModified: Date | null;
  statusCode: 200 | 206;
  stream: Readable;
};

export type ObjectHeadResult = Omit<ObjectStreamResult, 'stream'>;

export type ListedStorageObject = {
  key: string;
  lastModified: Date | null;
  storagePolicyId?: string | null;
};

@Injectable()
export class StorageObjectService {
  private readonly signer: Signer;

  constructor(
    private readonly config: ConfigService,
    private readonly settingsUsage: StorageSettingsUsageService,
    @Optional()
    @Inject(STORAGE_SIGNER)
    signer: Signer = getSignedUrl,
    @Optional()
    private readonly policiesService?: StoragePoliciesService,
  ) {
    this.signer = signer;
  }

  async createPresignedUpload(
    key: string,
    contentType = 'application/octet-stream',
    policyId?: string | null,
  ) {
    const expiresInSeconds = 900;
    const settings = await this.getConnectionSettings(key, policyId);
    const bucket = this.getBucket(settings);
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
    });
    const signedUrl = await this.signer(
      this.createPresignClient(settings),
      command,
      {
        expiresIn: expiresInSeconds,
      },
    );

    return {
      key,
      bucket,
      method: 'PUT' as const,
      url: signedUrl,
      headers: {
        'Content-Type': contentType,
      },
      expiresInSeconds,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    };
  }

  async createMultipartUpload(
    key: string,
    contentType = 'application/octet-stream',
    policyId?: string | null,
  ) {
    const settings = await this.getConnectionSettings(key, policyId);
    const result = await this.createClient(settings).send(
      new CreateMultipartUploadCommand({
        Bucket: this.getBucket(settings),
        ContentType: contentType,
        Key: key,
      }),
    );
    if (!result.UploadId) {
      throw new ServiceUnavailableException(
        'Object storage multipart upload failed to start',
      );
    }
    return {
      key,
      uploadId: result.UploadId,
    };
  }

  async createMultipartUploadPartUrl(input: {
    expectedSize: number;
    objectKey: string;
    partIndex: number;
    policyId?: string | null;
    uploadId: string;
  }) {
    if (!Number.isSafeInteger(input.expectedSize) || input.expectedSize < 0) {
      throw new BadRequestException('Expected upload chunk size is invalid');
    }
    const expiresInSeconds = 900;
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    const command = new UploadPartCommand({
      Bucket: this.getBucket(settings),
      ContentLength: input.expectedSize,
      Key: input.objectKey,
      PartNumber: input.partIndex + 1,
      UploadId: input.uploadId,
    });
    const signedUrl = await this.signer(
      this.createPresignClient(settings),
      command,
      {
        expiresIn: expiresInSeconds,
      },
    );

    return {
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      expiresInSeconds,
      headers: {},
      method: 'PUT' as const,
      partIndex: input.partIndex,
      uploadId: input.uploadId,
      url: signedUrl,
    };
  }

  async findMultipartUploadPart(input: {
    objectKey: string;
    partIndex: number;
    policyId?: string | null;
    uploadId: string;
  }) {
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    const response = await this.createClient(settings).send(
      new ListPartsCommand({
        Bucket: this.getBucket(settings),
        Key: input.objectKey,
        MaxParts: 1,
        PartNumberMarker: String(input.partIndex),
        UploadId: input.uploadId,
      }),
    );
    const partNumber = input.partIndex + 1;
    const part = response.Parts?.find((item) => item.PartNumber === partNumber);
    if (!part?.ETag) {
      throw new BadRequestException('Uploaded multipart part was not found');
    }
    return {
      eTag: part.ETag,
      partIndex: input.partIndex,
      sizeBytes: part.Size ?? null,
    };
  }

  async completeMultipartUpload(input: {
    contentType?: string;
    objectKey: string;
    parts: { eTag: string; partIndex: number }[];
    policyId?: string | null;
    uploadId: string;
  }) {
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    if (input.parts.length === 0) {
      await this.abortMultipartUpload({
        objectKey: input.objectKey,
        policyId: input.policyId,
        uploadId: input.uploadId,
      }).catch(() => undefined);
      await this.createClient(settings).send(
        new PutObjectCommand({
          Body: Buffer.alloc(0),
          Bucket: this.getBucket(settings),
          ContentType: input.contentType || 'application/octet-stream',
          Key: input.objectKey,
        }),
      );
      return { objectKey: input.objectKey, stored: true };
    }

    const sortedParts = [...input.parts].sort(
      (left, right) => left.partIndex - right.partIndex,
    );
    await this.createClient(settings).send(
      new CompleteMultipartUploadCommand({
        Bucket: this.getBucket(settings),
        Key: input.objectKey,
        MultipartUpload: {
          Parts: sortedParts.map((part) => ({
            ETag: part.eTag,
            PartNumber: part.partIndex + 1,
          })),
        },
        UploadId: input.uploadId,
      }),
    );
    return { objectKey: input.objectKey, stored: true };
  }

  async abortMultipartUpload(input: {
    objectKey: string;
    policyId?: string | null;
    uploadId: string;
  }) {
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    try {
      await this.createClient(settings).send(
        new AbortMultipartUploadCommand({
          Bucket: this.getBucket(settings),
          Key: input.objectKey,
          UploadId: input.uploadId,
        }),
      );
    } catch (error) {
      if (this.isNotFoundError(error)) return;
      throw error;
    }
  }

  async openObjectStream(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectStreamResult> {
    input.signal?.throwIfAborted();
    if (
      input.objectKey.startsWith('local/') &&
      !this.isLocalObjectKey(input.objectKey)
    ) {
      throw new BadRequestException('Local object key is invalid');
    }
    if (!this.isLocalObjectKey(input.objectKey)) {
      return this.openDistributedObjectStream(input);
    }

    const filePath = await this.resolveExistingLocalObjectPath(
      input.objectKey,
      input.policyId,
    );
    let fileHandle;
    let fileStat;
    try {
      fileHandle = await fileSystem.open(filePath, 'r');
      fileStat = await fileHandle.stat();
      if (!fileStat.isFile()) throw new Error('Not a file');
    } catch (error) {
      await fileHandle?.close().catch(() => undefined);
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new NotFoundException('Stored object not found');
      }
      throw error;
    }
    const etag = this.createLocalStrongEtag(fileStat);
    const applyRange = matchesIfRange(input.ifRange, {
      etag,
      lastModified: fileStat.mtime,
    });
    let range = null;
    try {
      range = applyRange
        ? resolveObjectByteRange(input.range, fileStat.size)
        : null;
    } catch (error) {
      await fileHandle.close().catch(() => undefined);
      throw error;
    }

    return {
      acceptRanges: 'bytes',
      contentLength: range?.length ?? fileStat.size,
      contentRange: range
        ? `bytes ${range.start}-${range.end}/${fileStat.size}`
        : null,
      contentType: 'application/octet-stream',
      etag,
      lastModified: fileStat.mtime,
      statusCode: range ? 206 : 200,
      stream: fileHandle.createReadStream({
        ...(range ?? {}),
        autoClose: true,
      }),
    };
  }

  async headObject(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectHeadResult> {
    input.signal?.throwIfAborted();
    if (
      input.objectKey.startsWith('local/') &&
      !this.isLocalObjectKey(input.objectKey)
    ) {
      throw new BadRequestException('Local object key is invalid');
    }
    if (!this.isLocalObjectKey(input.objectKey)) {
      return this.headDistributedObject(input);
    }

    const filePath = await this.resolveExistingLocalObjectPath(
      input.objectKey,
      input.policyId,
    );
    let fileStat;
    try {
      fileStat = await stat(filePath);
      if (!fileStat.isFile()) throw new Error('Not a file');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new NotFoundException('Stored object not found');
      }
      throw error;
    }
    const etag = this.createLocalStrongEtag(fileStat);

    return {
      acceptRanges: 'bytes',
      contentLength: fileStat.size,
      contentRange: null,
      contentType: 'application/octet-stream',
      etag,
      lastModified: fileStat.mtime,
      statusCode: 200,
    };
  }

  async assertObjectExists(
    key: string,
    expectedSize?: number,
    policyId?: string | null,
  ) {
    if (
      expectedSize !== undefined &&
      (!Number.isSafeInteger(expectedSize) || expectedSize < 0)
    ) {
      throw new BadRequestException('Expected object size is invalid');
    }

    if (this.isLocalObjectKey(key)) {
      await this.assertLocalObjectExists(key, expectedSize, policyId);
      return;
    }

    const settings = await this.getConnectionSettings(key, policyId);
    const bucket = this.getBucket(settings);
    try {
      const response = await this.createClient(settings).send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );
      if (
        expectedSize !== undefined &&
        this.normalizeObjectSize(response.ContentLength) !== expectedSize
      ) {
        throw new BadRequestException('Uploaded object size does not match');
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (this.isNotFoundError(error)) {
        throw new BadRequestException('Uploaded object was not found');
      }
      throw new ServiceUnavailableException(
        'Object storage verification failed',
      );
    }
  }

  async objectExists(
    key: string,
    expectedSize?: number,
    policyId?: string | null,
  ) {
    try {
      await this.assertObjectExists(key, expectedSize, policyId);
      return true;
    } catch (error) {
      if (error instanceof BadRequestException) return false;
      throw error;
    }
  }

  async writeLocalUpload(
    objectKey: string,
    stream: Readable,
    policyId?: string | null,
  ) {
    if (!this.isLocalObjectKey(objectKey)) {
      throw new BadRequestException('Local object key is invalid');
    }

    const filePath = await this.resolveWriteLocalObjectPath(
      objectKey,
      policyId,
    );
    const stagedPath = `${filePath}.${randomBytes(8).toString('hex')}.tmp`;
    await mkdir(dirname(filePath), { recursive: true });
    try {
      await pipeline(stream, createWriteStream(stagedPath));
      await fileSystem.rename(stagedPath, filePath);
      return { objectKey, stored: true };
    } catch (error) {
      await rm(stagedPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async writeObjectStream(input: {
    contentType?: string;
    expectedSizeBytes?: number;
    objectKey: string;
    policyId?: string | null;
    signal?: AbortSignal;
    stream: Readable;
  }): Promise<{ checksumSha256: string; sizeBytes: number }> {
    input.signal?.throwIfAborted();
    if (
      input.expectedSizeBytes !== undefined &&
      (!Number.isSafeInteger(input.expectedSizeBytes) ||
        input.expectedSizeBytes < 0)
    ) {
      throw new BadRequestException('Expected object size is invalid');
    }
    if (this.isLocalObjectKey(input.objectKey)) {
      return this.writeLocalObjectStream(input);
    }
    return this.writeDistributedObjectStream(input);
  }

  private async writeLocalObjectStream(input: {
    expectedSizeBytes?: number;
    objectKey: string;
    policyId?: string | null;
    signal?: AbortSignal;
    stream: Readable;
  }): Promise<{ checksumSha256: string; sizeBytes: number }> {
    const filePath = await this.resolveWriteLocalObjectPath(
      input.objectKey,
      input.policyId,
    );
    const stagedPath = `${filePath}.${randomBytes(8).toString('hex')}.tmp`;
    await mkdir(dirname(filePath), { recursive: true });
    const hash = createHash('sha256');
    let sizeBytes = 0;
    const expectedSize = input.expectedSizeBytes;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (input.signal?.aborted) {
          callback(new Error('Storage stream write aborted'));
          return;
        }
        sizeBytes += chunk.length;
        if (expectedSize !== undefined && sizeBytes > expectedSize) {
          callback(new BadRequestException('Object size does not match'));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(input.stream, meter, createWriteStream(stagedPath), {
        signal: input.signal,
      });
      if (expectedSize !== undefined && sizeBytes !== expectedSize) {
        throw new BadRequestException('Object size does not match');
      }
      await fileSystem.rename(stagedPath, filePath);
      return {
        checksumSha256: hash.digest('hex'),
        sizeBytes,
      };
    } catch (error) {
      await rm(stagedPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async writeDistributedObjectStream(input: {
    contentType?: string;
    expectedSizeBytes?: number;
    objectKey: string;
    policyId?: string | null;
    signal?: AbortSignal;
    stream: Readable;
  }): Promise<{ checksumSha256: string; sizeBytes: number }> {
    if (!input.objectKey.trim() || hasControlCharacter(input.objectKey)) {
      throw new BadRequestException('Object key is invalid');
    }
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    const client = this.createClient(settings);
    const bucket = this.getBucket(settings);
    const contentType = input.contentType || 'application/octet-stream';
    const partSizeBytes = 8 * 1024 * 1024; // 8 MiB (>= 5 MiB S3 multipart minimum)
    const hash = createHash('sha256');
    let sizeBytes = 0;
    let bufferedChunks: Buffer[] = [];
    let bufferedBytes = 0;
    let uploadId: string | null = null;
    const completedParts: Array<{ ETag: string; PartNumber: number }> = [];

    const flushMultipartPart = async (partBuffer: Buffer) => {
      if (!uploadId) {
        const created = await client.send(
          new CreateMultipartUploadCommand({
            Bucket: bucket,
            ContentType: contentType,
            Key: input.objectKey,
          }),
          { abortSignal: input.signal },
        );
        if (!created.UploadId) {
          throw new ServiceUnavailableException(
            'Object storage multipart upload failed to start',
          );
        }
        uploadId = created.UploadId;
      }
      const partNumber = completedParts.length + 1;
      const uploaded = await client.send(
        new UploadPartCommand({
          Body: partBuffer,
          Bucket: bucket,
          ContentLength: partBuffer.byteLength,
          Key: input.objectKey,
          PartNumber: partNumber,
          UploadId: uploadId,
        }),
        { abortSignal: input.signal },
      );
      if (!uploaded.ETag) {
        throw new ServiceUnavailableException(
          'Object storage multipart part upload returned no ETag',
        );
      }
      completedParts.push({ ETag: uploaded.ETag, PartNumber: partNumber });
    };

    try {
      for await (const rawChunk of input.stream) {
        input.signal?.throwIfAborted();
        const chunk = Buffer.isBuffer(rawChunk)
          ? rawChunk
          : Buffer.from(rawChunk as Uint8Array);
        if (chunk.byteLength === 0) continue;
        sizeBytes += chunk.byteLength;
        if (
          input.expectedSizeBytes !== undefined &&
          sizeBytes > input.expectedSizeBytes
        ) {
          throw new BadRequestException('Object size does not match');
        }
        hash.update(chunk);
        bufferedChunks.push(chunk);
        bufferedBytes += chunk.byteLength;

        while (bufferedBytes >= partSizeBytes) {
          const combined =
            bufferedChunks.length === 1
              ? bufferedChunks[0]
              : Buffer.concat(bufferedChunks, bufferedBytes);
          const partBuffer = combined.subarray(0, partSizeBytes);
          const remainder = combined.subarray(partSizeBytes);
          bufferedChunks = remainder.byteLength > 0 ? [remainder] : [];
          bufferedBytes = remainder.byteLength;
          await flushMultipartPart(partBuffer);
        }
      }

      input.signal?.throwIfAborted();
      if (
        input.expectedSizeBytes !== undefined &&
        sizeBytes !== input.expectedSizeBytes
      ) {
        throw new BadRequestException('Object size does not match');
      }

      const finalBuffer =
        bufferedBytes > 0
          ? bufferedChunks.length === 1
            ? bufferedChunks[0]
            : Buffer.concat(bufferedChunks, bufferedBytes)
          : Buffer.alloc(0);

      if (!uploadId) {
        await client.send(
          new PutObjectCommand({
            Body: finalBuffer,
            Bucket: bucket,
            ContentLength: finalBuffer.byteLength,
            ContentType: contentType,
            Key: input.objectKey,
          }),
          { abortSignal: input.signal },
        );
      } else {
        if (finalBuffer.byteLength > 0) {
          await flushMultipartPart(finalBuffer);
        }
        await client.send(
          new CompleteMultipartUploadCommand({
            Bucket: bucket,
            Key: input.objectKey,
            MultipartUpload: { Parts: completedParts },
            UploadId: uploadId,
          }),
          { abortSignal: input.signal },
        );
      }

      return {
        checksumSha256: hash.digest('hex'),
        sizeBytes,
      };
    } catch (error) {
      if (!input.stream.destroyed) {
        input.stream.destroy();
      }
      if (uploadId) {
        await client
          .send(
            new AbortMultipartUploadCommand({
              Bucket: bucket,
              Key: input.objectKey,
              UploadId: uploadId,
            }),
          )
          .catch(() => undefined);
      }
      throw error;
    }
  }

  async writeUploadSessionPart(
    sessionId: string,
    partIndex: number,
    stream: Readable,
    expectedSize: number,
  ) {
    if (!Number.isSafeInteger(expectedSize) || expectedSize < 0) {
      throw new BadRequestException('Expected upload chunk size is invalid');
    }
    const partPath = this.resolveUploadSessionPartPath(sessionId, partIndex);
    const stagedPartPath = `${partPath}.${randomBytes(8).toString('hex')}.tmp`;
    await mkdir(dirname(partPath), { recursive: true });
    let writtenBytes = 0;
    const enforceExpectedSize = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        writtenBytes += chunk.length;
        if (writtenBytes > expectedSize) {
          callback(
            new BadRequestException('Upload chunk size does not match session'),
          );
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(
        stream,
        enforceExpectedSize,
        createWriteStream(stagedPartPath),
      );
      if (writtenBytes !== expectedSize) {
        throw new BadRequestException(
          'Upload chunk size does not match session',
        );
      }
      await fileSystem.rename(stagedPartPath, partPath);
      return { sizeBytes: writtenBytes };
    } catch (error) {
      await rm(stagedPartPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async composeUploadSessionParts(input: {
    contentType?: string;
    expectedSize: number;
    objectKey: string;
    operationId: string;
    partIndexes: number[];
    policyId?: string | null;
    refreshOperationLease?: () => Promise<void>;
    sessionId: string;
  }) {
    this.assertSafeComposeOperationId(input.operationId);
    if (!Number.isSafeInteger(input.expectedSize) || input.expectedSize < 0) {
      throw new BadRequestException('Expected object size is invalid');
    }
    const sessionDirectory = this.resolveUploadSessionDirectory(
      input.sessionId,
    );
    const localObject = this.isLocalObjectKey(input.objectKey);
    // Each completion token owns its staging file; the final lease refresh
    // fences superseded tokens before the staged file is published.
    const stagedObjectPath = localObject
      ? resolve(
          this.resolveLocalComposeStagingDirectory(input.sessionId),
          `${input.operationId}.tmp`,
        )
      : resolve(sessionDirectory, `assembled-${input.operationId}.tmp`);
    await rm(stagedObjectPath, { force: true });
    await mkdir(dirname(stagedObjectPath), { recursive: true });

    try {
      if (input.partIndexes.length === 0) {
        await writeFile(stagedObjectPath, Buffer.alloc(0));
      } else {
        for (const partIndex of input.partIndexes) {
          const partPath = this.resolveUploadSessionPartPath(
            input.sessionId,
            partIndex,
          );
          await pipeline(
            createReadStream(partPath),
            createWriteStream(stagedObjectPath, { flags: 'a' }),
          );
          await input.refreshOperationLease?.();
        }
      }

      const stagedStat = await stat(stagedObjectPath);
      if (!stagedStat.isFile() || stagedStat.size !== input.expectedSize) {
        throw new BadRequestException(
          'Composed upload size does not match session',
        );
      }

      if (localObject) {
        const finalObjectPath = await this.resolveWriteLocalObjectPath(
          input.objectKey,
          input.policyId,
        );
        await mkdir(dirname(finalObjectPath), { recursive: true });
        let existingStat: Stats | null = null;
        try {
          existingStat = await stat(finalObjectPath);
        } catch (error) {
          if (!this.isNotFoundError(error)) {
            throw new ServiceUnavailableException(
              'Local object storage verification failed',
            );
          }
        }
        await input.refreshOperationLease?.();
        if (
          existingStat?.isFile() &&
          existingStat.size === input.expectedSize
        ) {
          return { objectKey: input.objectKey, stored: true };
        }
        if (existingStat) {
          if (!existingStat.isFile()) {
            throw new BadRequestException('Uploaded local file was not found');
          }
          await rm(finalObjectPath, { force: true });
        }
        await input.refreshOperationLease?.();
        await fileSystem.rename(stagedObjectPath, finalObjectPath);
      } else {
        await input.refreshOperationLease?.();
        const settings = await this.getConnectionSettings(
          input.objectKey,
          input.policyId,
        );
        await this.createClient(settings).send(
          new PutObjectCommand({
            Body: createReadStream(stagedObjectPath),
            Bucket: this.getBucket(settings),
            ContentType: input.contentType ?? 'application/octet-stream',
            Key: input.objectKey,
          }),
        );
      }

      return { objectKey: input.objectKey, stored: true };
    } finally {
      await rm(stagedObjectPath, { force: true }).catch(() => undefined);
    }
  }

  async deleteUploadSessionParts(sessionId: string) {
    await Promise.all([
      rm(this.resolveUploadSessionDirectory(sessionId), {
        recursive: true,
        force: true,
      }),
      rm(this.resolveLocalComposeStagingDirectory(sessionId), {
        recursive: true,
        force: true,
      }),
    ]);
  }

  async deleteObject(objectKey: string, policyId?: string | null) {
    if (this.isLocalObjectKey(objectKey)) {
      const targetPath = await this.resolveExistingLocalObjectPath(
        objectKey,
        policyId,
      );
      await rm(targetPath, { force: true });
      return;
    }

    const settings = await this.getConnectionSettings(objectKey, policyId);
    await this.createClient(settings).send(
      new DeleteObjectCommand({
        Bucket: this.getBucket(settings),
        Key: objectKey,
      }),
    );
  }

  async listObjects(prefix?: string): Promise<ListedStorageObject[]> {
    if (prefix?.startsWith('local/')) {
      return this.listLocalObjects(prefix);
    }
    if (prefix) {
      return this.listDistributedObjects(prefix);
    }
    const storageMode = await this.getStorageMode();
    if (storageMode === 'local') {
      return this.listLocalObjects();
    }
    if (storageMode === 'hybrid') {
      const [localObjects, distributedObjects] = await Promise.all([
        this.listLocalObjects(),
        this.listDistributedObjects(),
      ]);
      return [...localObjects, ...distributedObjects];
    }

    return this.listDistributedObjects();
  }

  async listBackendObjects(
    backend: 'local' | 'object',
    prefix?: string,
  ): Promise<ListedStorageObject[]> {
    return backend === 'local'
      ? this.listLocalObjects(prefix)
      : this.listDistributedObjects(prefix);
  }

  async listPolicyObjects(options: {
    includeLocal: boolean;
    includeObject: boolean;
    prefixes?: string[];
  }): Promise<ListedStorageObject[]> {
    const prefixes = options.prefixes?.length ? options.prefixes : [undefined];
    const results: ListedStorageObject[] = [];
    const localPrefixes = prefixes.filter(
      (prefix) => prefix === undefined || prefix.startsWith('local/'),
    );
    const objectPrefixes = prefixes.filter(
      (prefix) => prefix === undefined || !prefix.startsWith('local/'),
    );

    if (options.includeLocal && localPrefixes.length > 0) {
      const lists = await Promise.all(
        localPrefixes.map((prefix) => this.listLocalObjects(prefix)),
      );
      results.push(...lists.flat());
    }
    if (options.includeObject && objectPrefixes.length > 0) {
      const lists = await Promise.all(
        objectPrefixes.map((prefix) => this.listDistributedObjects(prefix)),
      );
      results.push(...lists.flat());
    }
    return this.deduplicateListedObjects(results);
  }

  private deduplicateListedObjects(items: ListedStorageObject[]) {
    const byCompositeKey = new Map<string, ListedStorageObject>();
    for (const item of items) {
      const compositeKey = `${item.storagePolicyId ?? ''}::${item.key}`;
      const existing = byCompositeKey.get(compositeKey);
      if (
        !existing ||
        (item.lastModified !== null &&
          (existing.lastModified === null ||
            item.lastModified.getTime() > existing.lastModified.getTime()))
      ) {
        byCompositeKey.set(compositeKey, item);
      }
    }
    return [...byCompositeKey.values()];
  }

  private async listDistributedObjects(
    prefix?: string,
  ): Promise<ListedStorageObject[]> {
    if (
      this.policiesService &&
      typeof this.policiesService.listPolicyRecords === 'function'
    ) {
      const policies = await this.policiesService.listPolicyRecords();
      const configuredObjectPolicies = policies.filter(
        (policy) =>
          policy.providerType !== 'local' &&
          this.policiesService!.isPolicyConfigured(policy),
      );
      if (configuredObjectPolicies.length > 0) {
        const objects: ListedStorageObject[] = [];
        for (const policy of configuredObjectPolicies) {
          const policyObjects = await this.listDistributedObjectsForSettings(
            {
              endpoint: policy.endpoint,
              region: policy.region,
              bucket: policy.bucket,
              accessKeyId: policy.accessKeyId,
              secretAccessKey: policy.secretAccessKey,
              forcePathStyle: policy.forcePathStyle,
            },
            prefix,
            policy.id,
          );
          objects.push(...policyObjects);
        }
        return objects;
      }
    }

    const settings = await this.getResolvedSettings();
    return this.listDistributedObjectsForSettings(settings, prefix, null);
  }

  private async listDistributedObjectsForSettings(
    settings: ObjectStorageConnectionSettings,
    prefix: string | undefined,
    storagePolicyId: string | null,
  ): Promise<ListedStorageObject[]> {
    const client = this.createClient(settings);
    const bucket = this.getBucket(settings);
    const objects: ListedStorageObject[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          ContinuationToken: continuationToken,
          Prefix: prefix,
        }),
      );
      response.Contents?.forEach((item) => {
        if (item.Key) {
          objects.push({
            key: item.Key,
            lastModified: item.LastModified ?? null,
            ...(storagePolicyId ? { storagePolicyId } : {}),
          });
        }
      });
      continuationToken = response.NextContinuationToken;
    } while (continuationToken);

    return objects;
  }

  async listObjectKeys(prefix?: string) {
    return (await this.listObjects(prefix)).map((item) => item.key);
  }

  async readObjectText(
    objectKey: string,
    maxBytes = 1024 * 1024,
    policyId?: string | null,
  ) {
    if (this.isLocalObjectKey(objectKey)) {
      const filePath = await this.resolveExistingLocalObjectPath(
        objectKey,
        policyId,
      );
      let fileStat: Stats;
      try {
        fileStat = await stat(filePath);
      } catch (error) {
        if (this.isNotFoundError(error)) {
          throw new NotFoundException('Stored object not found');
        }
        throw error;
      }
      if (fileStat.size > maxBytes) {
        throw new BadRequestException('File is too large to edit as text');
      }
      try {
        return await readFile(filePath, 'utf8');
      } catch (error) {
        if (this.isNotFoundError(error)) {
          throw new NotFoundException('Stored object not found');
        }
        throw error;
      }
    }

    const settings = await this.getConnectionSettings(objectKey, policyId);
    let response;
    try {
      response = await this.createClient(settings).send(
        new GetObjectCommand({
          Bucket: this.getBucket(settings),
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (this.isNotFoundError(error)) {
        throw new NotFoundException('Stored object not found');
      }
      throw error;
    }
    if (
      typeof response.ContentLength === 'number' &&
      response.ContentLength > maxBytes
    ) {
      const readable = response.Body as { destroy?: () => void } | undefined;
      readable?.destroy?.();
      throw new BadRequestException('File is too large to edit as text');
    }
    if (!response.Body) return '';
    if (
      response.Body instanceof Readable ||
      (typeof response.Body === 'object' &&
        Symbol.asyncIterator in response.Body)
    ) {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const stream = this.toNodeReadable(response.Body);
      try {
        for await (const chunk of stream) {
          const buf = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk as Uint8Array);
          totalBytes += buf.byteLength;
          if (totalBytes > maxBytes) {
            stream.destroy();
            throw new BadRequestException('File is too large to edit as text');
          }
          chunks.push(buf);
        }
      } catch (error) {
        if (!stream.destroyed) stream.destroy();
        throw error;
      }
      return Buffer.concat(chunks, totalBytes).toString('utf8');
    }
    const body = await response.Body.transformToByteArray();
    if (!body) return '';
    if (body.byteLength > maxBytes) {
      throw new BadRequestException('File is too large to edit as text');
    }
    return Buffer.from(body).toString('utf8');
  }

  async writeObjectText(
    objectKey: string,
    content: string,
    contentType = 'text/plain; charset=utf-8',
    policyId?: string | null,
  ) {
    if (this.isLocalObjectKey(objectKey)) {
      const filePath = await this.resolveWriteLocalObjectPath(
        objectKey,
        policyId,
      );
      const stagedPath = `${filePath}.${randomBytes(8).toString('hex')}.tmp`;
      await mkdir(dirname(filePath), { recursive: true });
      try {
        await writeFile(stagedPath, content, 'utf8');
        await fileSystem.rename(stagedPath, filePath);
      } catch (error) {
        await rm(stagedPath, { force: true }).catch(() => undefined);
        throw error;
      }
      return;
    }

    const settings = await this.getConnectionSettings(objectKey, policyId);
    await this.createClient(settings).send(
      new PutObjectCommand({
        Body: content,
        Bucket: this.getBucket(settings),
        ContentType: contentType,
        Key: objectKey,
      }),
    );
  }

  async getStorageMode() {
    if (!(await this.distributedStorageEnabled())) {
      return 'local';
    }
    if (typeof this.settingsUsage.getStorageMode === 'function') {
      return this.settingsUsage.getStorageMode();
    }
    return 'object';
  }

  async distributedStorageEnabled() {
    return this.settingsUsage.distributedStorageEnabled();
  }

  private async openDistributedObjectStream(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectStreamResult> {
    if (!input.objectKey.trim() || hasControlCharacter(input.objectKey)) {
      throw new BadRequestException('Object key is invalid');
    }
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    const client = this.createClient(settings);
    const bucket = this.getBucket(settings);

    try {
      let range = null;
      let totalSize: number | null = null;
      let rangeIfMatch: string | undefined;
      if (input.range?.trim()) {
        const head = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: input.objectKey }),
          { abortSignal: input.signal },
        );
        totalSize = this.normalizeObjectSize(head.ContentLength);
        const applyRange = matchesIfRange(input.ifRange, {
          etag: head.ETag ?? null,
          lastModified: head.LastModified ?? null,
        });
        range = applyRange
          ? resolveObjectByteRange(input.range, totalSize)
          : null;
        if (range && head.ETag) {
          rangeIfMatch = head.ETag;
        }
      }
      const response = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: input.objectKey,
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
          ...(rangeIfMatch ? { IfMatch: rangeIfMatch } : {}),
        }),
        { abortSignal: input.signal },
      );
      const stream = this.toNodeReadable(response.Body);
      const contentLength = range
        ? range.length
        : this.normalizeObjectSize(response.ContentLength);

      return {
        acceptRanges: 'bytes',
        contentLength,
        contentRange:
          range && totalSize !== null
            ? `bytes ${range.start}-${range.end}/${totalSize}`
            : null,
        contentType: response.ContentType || 'application/octet-stream',
        etag: response.ETag ?? null,
        lastModified: response.LastModified ?? null,
        statusCode: range ? 206 : 200,
        stream,
      };
    } catch (error) {
      if (
        input.signal?.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw error;
      }
      if (this.isNotFoundError(error)) {
        throw new NotFoundException('Stored object not found');
      }
      if (this.isPreconditionFailedError(error)) {
        throw new PreconditionFailedException(
          'Stored object changed while reading byte range',
        );
      }
      if (
        error instanceof BadRequestException ||
        error instanceof RangeNotSatisfiableException
      ) {
        throw error;
      }
      throw new ServiceUnavailableException('Stored object could not be read');
    }
  }

  private async headDistributedObject(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectHeadResult> {
    if (!input.objectKey.trim() || hasControlCharacter(input.objectKey)) {
      throw new BadRequestException('Object key is invalid');
    }
    const settings = await this.getConnectionSettings(
      input.objectKey,
      input.policyId,
    );
    const client = this.createClient(settings);
    const bucket = this.getBucket(settings);

    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: input.objectKey }),
        { abortSignal: input.signal },
      );
      const totalSize = this.normalizeObjectSize(head.ContentLength);
      const etag = head.ETag ?? null;
      const lastModified = head.LastModified ?? null;

      return {
        acceptRanges: 'bytes',
        contentLength: totalSize,
        contentRange: null,
        contentType: head.ContentType || 'application/octet-stream',
        etag,
        lastModified,
        statusCode: 200,
      };
    } catch (error) {
      if (
        input.signal?.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw error;
      }
      if (this.isNotFoundError(error)) {
        throw new NotFoundException('Stored object not found');
      }
      if (this.isPreconditionFailedError(error)) {
        throw new PreconditionFailedException(
          'Stored object changed while reading byte range',
        );
      }
      if (
        error instanceof BadRequestException ||
        error instanceof RangeNotSatisfiableException
      ) {
        throw error;
      }
      throw new ServiceUnavailableException('Stored object could not be read');
    }
  }

  private createLocalStrongEtag(fileStat: Stats) {
    const hash = createHash('sha256')
      .update(
        `${fileStat.size}:${Math.trunc(fileStat.mtimeMs)}:${fileStat.ino}`,
      )
      .digest('hex')
      .slice(0, 32);
    return `"${hash}"`;
  }

  private normalizeObjectSize(value: number | undefined) {
    if (!Number.isSafeInteger(value) || value === undefined || value < 0) {
      throw new ServiceUnavailableException('Stored object size is invalid');
    }
    return value;
  }

  private toNodeReadable(body: unknown) {
    if (body instanceof Readable) return body;
    if (body && typeof body === 'object' && Symbol.asyncIterator in body) {
      return Readable.from(body as AsyncIterable<Uint8Array>);
    }
    throw new ServiceUnavailableException('Stored object body is unavailable');
  }

  private createClient(settings: ObjectStorageConnectionSettings) {
    return this.settingsUsage.createClient(settings);
  }

  private getBucket(settings: ObjectStorageConnectionSettings) {
    return this.settingsUsage.getBucket(settings);
  }

  private getResolvedSettings() {
    return this.settingsUsage.getResolvedSettings();
  }

  private async getConnectionSettings(
    objectKey: string,
    policyId?: string | null,
  ): Promise<ObjectStorageConnectionSettings> {
    if (this.policiesService) {
      const policy = await this.policiesService.resolvePolicyForBlob({
        objectKey,
        policyId,
      });
      if (policy && policy.providerType !== 'local') {
        return {
          accessKeyId: policy.accessKeyId,
          bucket: policy.bucket,
          endpoint: policy.endpoint,
          forcePathStyle: policy.forcePathStyle,
          region: policy.region,
          secretAccessKey: policy.secretAccessKey,
        };
      }
    }
    return this.getResolvedSettings();
  }

  private resolveLocalPathInRoot(rootPath: string, key: string) {
    const root = resolve(rootPath);
    const filePath = resolve(root, key.slice('local/'.length));
    if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
      throw new BadRequestException('Local object key is outside storage root');
    }
    return filePath;
  }

  private async resolveWriteLocalObjectPath(
    key: string,
    policyId?: string | null,
  ) {
    if (this.policiesService) {
      const policy = await this.policiesService.resolvePolicyForBlob({
        objectKey: key,
        policyId,
      });
      if (policy?.providerType === 'local' && policy.localSubpath) {
        return this.resolveLocalPathInRoot(
          this.policiesService.resolveLocalPolicyRoot(policy.localSubpath),
          key,
        );
      }
    }
    return this.resolveLocalObjectPath(key);
  }

  private async resolveExistingLocalObjectPath(
    key: string,
    policyId?: string | null,
  ) {
    if (this.policiesService) {
      const policy = await this.policiesService.resolvePolicyForBlob({
        objectKey: key,
        policyId,
      });
      if (policy?.providerType === 'local' && policy.localSubpath) {
        const candidate = this.resolveLocalPathInRoot(
          this.policiesService.resolveLocalPolicyRoot(policy.localSubpath),
          key,
        );
        try {
          await stat(candidate);
          return candidate;
        } catch {
          // Fall back to base root if legacy file was stored at root
        }
      }
    }
    return this.resolveLocalObjectPath(key);
  }

  private getLocalRoot() {
    return this.settingsUsage.getLocalRoot();
  }

  private getPublicObjectEndpoint() {
    return (
      this.config
        .get<string>('storage.publicEndpoint')
        ?.trim()
        .replace(/\/$/, '') ?? ''
    );
  }

  private createPresignClient(settings: ObjectStorageConnectionSettings) {
    const publicEndpoint = this.getPublicObjectEndpoint();
    if (!publicEndpoint) {
      return this.createClient(settings);
    }
    return this.createClient({
      ...settings,
      endpoint: publicEndpoint,
    });
  }

  private getUploadStagingRoot() {
    return resolve(dirname(resolve(this.getLocalRoot())), '.upload-parts');
  }

  private getLocalComposeStagingRoot() {
    return resolve(this.getLocalRoot(), '.upload-staging');
  }

  private async listLocalObjects(prefix?: string) {
    if (
      this.policiesService &&
      typeof this.policiesService.listPolicyRecords === 'function'
    ) {
      const policies = await this.policiesService.listPolicyRecords();
      const localPolicies = policies
        .filter((policy) => policy.providerType === 'local')
        .map((policy) => ({
          id: policy.id,
          root: resolve(
            this.policiesService!.resolveLocalPolicyRoot(policy.localSubpath),
          ),
        }));
      if (localPolicies.length > 0) {
        const objects: ListedStorageObject[] = [];
        for (const policy of localPolicies) {
          const excludedRoots = new Set<string>([
            this.getLocalComposeStagingRoot(),
          ]);
          for (const other of localPolicies) {
            if (
              other.id !== policy.id &&
              other.root.startsWith(`${policy.root}${sep}`)
            ) {
              excludedRoots.add(other.root);
            }
          }
          const policyObjects = await this.walkLocalObjectsDirectory(
            policy.root,
            excludedRoots,
            prefix,
            policy.id,
          );
          objects.push(...policyObjects);
        }
        return objects;
      }
    }

    const root = resolve(this.getLocalRoot());
    return this.walkLocalObjectsDirectory(
      root,
      new Set([this.getLocalComposeStagingRoot()]),
      prefix,
      null,
    );
  }

  private async walkLocalObjectsDirectory(
    root: string,
    excludedRoots: Set<string>,
    prefix: string | undefined,
    storagePolicyId: string | null,
  ): Promise<ListedStorageObject[]> {
    const objects: ListedStorageObject[] = [];

    const visit = async (directory: string) => {
      let entries: Dirent<string>[];
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const entryPath = resolve(directory, entry.name);
        if (excludedRoots.has(entryPath)) continue;
        if (entry.isDirectory()) {
          await visit(entryPath);
          continue;
        }
        if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
        const key = `local/${relative(root, entryPath).replace(/\\/g, '/')}`;
        if (prefix && !key.startsWith(prefix)) continue;
        let lastModified: Date | null = null;
        try {
          const entryStat = await stat(entryPath);
          if (!entryStat.isFile()) continue;
          lastModified = entryStat.mtime;
        } catch (error) {
          if (this.isNotFoundError(error)) continue;
          throw error;
        }
        objects.push({
          key,
          lastModified,
          ...(storagePolicyId ? { storagePolicyId } : {}),
        });
      }
    };

    await visit(root);
    return objects;
  }

  private isLocalObjectKey(key: string) {
    return (
      key.startsWith('local/') &&
      !key.includes('\\') &&
      !hasUnsafePathSegments(key)
    );
  }

  private resolveLocalObjectPath(key: string) {
    const root = resolve(this.getLocalRoot());
    const filePath = resolve(root, key.slice('local/'.length));
    if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
      throw new BadRequestException('Local object key is outside storage root');
    }
    return filePath;
  }

  private resolveUploadSessionDirectory(sessionId: string) {
    this.assertSafeUploadSessionId(sessionId);
    const root = this.getUploadStagingRoot();
    const directory = resolve(root, sessionId);
    if (directory !== root && !directory.startsWith(`${root}${sep}`)) {
      throw new BadRequestException('Upload session path is invalid');
    }
    return directory;
  }

  private resolveUploadSessionPartPath(sessionId: string, partIndex: number) {
    this.assertSafePartIndex(partIndex);
    return resolve(
      this.resolveUploadSessionDirectory(sessionId),
      `${partIndex}.part`,
    );
  }

  private resolveLocalComposeStagingDirectory(sessionId: string) {
    this.assertSafeUploadSessionId(sessionId);
    return resolve(this.getLocalComposeStagingRoot(), sessionId);
  }

  private assertSafeUploadSessionId(sessionId: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
      throw new BadRequestException('Upload session id is invalid');
    }
  }

  private assertSafeComposeOperationId(operationId: string) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(operationId)) {
      throw new BadRequestException('Upload compose operation id is invalid');
    }
  }

  private assertSafePartIndex(partIndex: number) {
    if (!Number.isInteger(partIndex) || partIndex < 0) {
      throw new BadRequestException('Upload part index is invalid');
    }
  }

  private async assertLocalObjectExists(
    key: string,
    expectedSize?: number,
    policyId?: string | null,
  ) {
    let fileStat: Stats;
    try {
      fileStat = await stat(
        await this.resolveExistingLocalObjectPath(key, policyId),
      );
    } catch (error) {
      if (this.isNotFoundError(error)) {
        throw new BadRequestException('Uploaded local file was not found');
      }
      throw new ServiceUnavailableException(
        'Local object storage verification failed',
      );
    }
    if (!fileStat.isFile()) {
      throw new BadRequestException('Uploaded local file was not found');
    }
    if (expectedSize !== undefined && fileStat.size !== expectedSize) {
      throw new BadRequestException('Uploaded local file size does not match');
    }
  }

  private isPreconditionFailedError(error: unknown) {
    const maybeError = error as {
      code?: string;
      name?: string;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      maybeError.code === 'PreconditionFailed' ||
      maybeError.name === 'PreconditionFailed' ||
      maybeError.$metadata?.httpStatusCode === 412
    );
  }

  private isNotFoundError(error: unknown) {
    const maybeError = error as {
      code?: string;
      name?: string;
      $metadata?: { httpStatusCode?: number };
    };
    return (
      maybeError.code === 'ENOENT' ||
      maybeError.code === 'ENOTDIR' ||
      maybeError.code === 'NoSuchKey' ||
      maybeError.name === 'NotFound' ||
      maybeError.name === 'NoSuchKey' ||
      maybeError.name === 'NoSuchUpload' ||
      maybeError.$metadata?.httpStatusCode === 404
    );
  }
}

function hasControlCharacter(value: string) {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
}
