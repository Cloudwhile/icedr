import { ArgumentsHost, HttpStatus, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { HttpStandardsExceptionFilter } from './http-standards.filter';
import { parseRfc3339Date } from './rfc3339-date';
import {
  createAttachmentContentDisposition,
  normalizeFileName,
} from '../security/file-name-policy';
import {
  hashPassword,
  needsPasswordRehash,
  verifyPasswordHash,
} from '../../modules/auth/core/password-security';
import {
  maskShareToken,
  parseShareAuditPrivacyPolicy,
  sanitizeShareAuditMetadata,
} from '../../modules/shares/share-audit-privacy';
import { EphemeralRecordsSweeperService } from '../maintenance/ephemeral-records-sweeper.service';
import { HealthController } from '../../modules/admin/health/health.controller';
import type { HealthService } from '../../modules/admin/health/health.service';
import type { PrismaService } from '../../database/prisma.service';

describe('Phase 3 P2 hardening', () => {
  it('hashes passwords with parameterized scrypt N>=32768 and verifies legacy hashes', async () => {
    const modernHash = await hashPassword('StrongPass!2026');
    expect(modernHash).toMatch(/^scrypt\$N=32768,r=8,p=1\$/);
    expect(needsPasswordRehash(modernHash)).toBe(false);
    await expect(
      verifyPasswordHash('StrongPass!2026', modernHash),
    ).resolves.toBe(true);
    await expect(
      verifyPasswordHash('WrongPass!2026', modernHash),
    ).resolves.toBe(false);

    const legacyHash =
      'scrypt$icedr-auth-invalid$5m3ozKIOc8ztEI2scnbBUoChYL6g8J2r8wIcRIgbsUSqFB3aJyC9v6VmxtTqUsoUxNQqR5Fe61bLEJO55CpWPA';
    expect(needsPasswordRehash(legacyHash)).toBe(true);
    expect(needsPasswordRehash('scrypt$N=16384,r=8,p=1$salt$hash')).toBe(true);
  });

  it('rejects Unicode BiDi/RTLO characters in file names and strips them in Content-Disposition', () => {
    expect(() => normalizeFileName('invoice\u202Egpj.exe')).toThrow(
      'File name contains invalid characters',
    );
    expect(() => normalizeFileName('report\u2066.pdf')).toThrow(
      'File name contains invalid characters',
    );
    const header = createAttachmentContentDisposition('invoice\u202Egpj.exe');
    expect(header).not.toContain('%E2%80%AE');
    expect(header).toContain('invoice_gpj.exe');
  });

  it('parses RFC 3339 dates strictly and expands date-only upper bounds to end of UTC day', () => {
    const start = parseRfc3339Date('2026-08-12', 'from', { endOfDay: false });
    const end = parseRfc3339Date('2026-08-12', 'to', { endOfDay: true });
    expect(start?.toISOString()).toBe('2026-08-12T00:00:00.000Z');
    expect(end?.toISOString()).toBe('2026-08-12T23:59:59.999Z');

    expect(() => parseRfc3339Date('2026-02-31', 'from')).toThrow();
    expect(() => parseRfc3339Date('May 1 2026', 'from')).toThrow();
    expect(() => parseRfc3339Date('2026', 'to')).toThrow();
  });

  it('maps Prisma P2025 errors to HTTP 404 NotFoundException', () => {
    const filter = new HttpStandardsExceptionFilter();
    const superCatch = jest
      .spyOn(
        Object.getPrototypeOf(HttpStandardsExceptionFilter.prototype),
        'catch',
      )
      .mockImplementation(() => undefined);
    const host = {
      getType: () => 'http',
      switchToHttp: () => ({
        getResponse: () => ({
          getHeader: () => undefined,
          setHeader: jest.fn(),
        }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch({ code: 'P2025', message: 'Record not found' }, host);
    expect(superCatch).toHaveBeenCalledWith(
      expect.any(NotFoundException),
      host,
    );
    superCatch.mockRestore();
  });

  it('masks share tokens and honors share audit privacy flags', () => {
    expect(maskShareToken('shr_1234567890abcdef')).toBe('share:shr_12...cdef');
    const policy = parseShareAuditPrivacyPolicy({
      ip: false,
      userAgent: false,
      downloads: false,
    });
    expect(policy).toEqual({ ip: false, userAgent: false, downloads: false });
    const cleaned = sanitizeShareAuditMetadata(
      {
        ip: '203.0.113.10',
        ipAddress: '203.0.113.10',
        requestIp: '203.0.113.10',
        userAgent: 'TestAgent/1.0',
        nodeId: 'node-1',
      },
      policy,
    );
    expect(cleaned).toEqual({ nodeId: 'node-1' });
  });

  it('returns HTTP 503 on public /health when degraded', async () => {
    const healthService = {
      getHealth: jest.fn().mockResolvedValue({
        status: 'degraded',
        service: 'icedr-api',
      }),
    } as unknown as HealthService;
    const controller = new HealthController(healthService);
    const status = jest.fn();
    const result = await controller.getHealth({
      status,
    } as unknown as Response);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(result).toEqual({ status: 'degraded', service: 'icedr-api' });
  });

  it('purges expired records across ephemeral tables', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      authSession: { deleteMany },
      authChallenge: { deleteMany },
      authStepUpToken: { deleteMany },
      authOAuthState: { deleteMany },
      authOAuthExchangeCode: { deleteMany },
      authPasswordReset: { deleteMany },
      authRateLimit: { deleteMany },
      fileDownloadIntent: { deleteMany },
      previewArtifact: { deleteMany },
      shareAccessSession: { deleteMany },
      shareEmailCode: { deleteMany },
      shareDownloadIntent: { deleteMany },
    } as unknown as PrismaService;

    const sweeper = new EphemeralRecordsSweeperService(prisma);
    const counts = await sweeper.sweepOnce(
      new Date('2026-08-12T00:00:00.000Z'),
    );
    expect(deleteMany).toHaveBeenCalledTimes(12);
    expect(counts.authSession).toBe(2);
    expect(counts.shareDownloadIntent).toBe(2);
  });
});
