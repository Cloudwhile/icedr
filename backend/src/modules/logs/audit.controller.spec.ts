import { ForbiddenException } from '@nestjs/common';
import { AdminGuardService } from '../../common/security/admin-guard.service';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

describe('AuditController', () => {
  function createController() {
    const listEvents = jest.fn(() =>
      Promise.resolve({
        items: [],
        limit: 100,
        offset: 0,
        total: 0,
      }),
    );
    const exportEvents = jest.fn(() =>
      Promise.resolve({
        body: '\uFEFFid,createdAt\r\n',
        contentType: 'text/csv; charset=utf-8',
        filename: 'icedr-audit-2026-08-12.csv',
      }),
    );
    const requirePermission = jest.fn(() =>
      Promise.resolve({ user: { role: 'admin' } }),
    );
    const auditService = {
      exportEvents,
      listEvents,
    } as unknown as AuditService;
    const adminGuard = {
      requirePermission,
    } as unknown as AdminGuardService;

    return {
      adminGuard,
      auditService,
      controller: new AuditController(auditService, adminGuard),
      exportEvents,
      listEvents,
      requirePermission,
    };
  }

  it('checks audit read permission before listing events', async () => {
    const { controller, listEvents, requirePermission } = createController();

    await controller.listEvents('Bearer admin', {
      scope: 'workspace',
      workspaceId: 'workspace-default',
      actor: 'account',
      result: 'failed',
      createdFrom: '2026-08-01T00:00:00.000Z',
      limit: '25',
    });

    expect(requirePermission).toHaveBeenCalledWith(
      'Bearer admin',
      'audit',
      'read',
    );
    expect(listEvents).toHaveBeenCalledWith({
      actor: 'account',
      createdFrom: '2026-08-01T00:00:00.000Z',
      limit: 25,
      result: 'failed',
      scope: 'workspace',
      workspaceId: 'workspace-default',
    });
  });

  it('does not query events when permission fails', async () => {
    const { controller, listEvents, requirePermission } = createController();
    requirePermission.mockRejectedValueOnce(new ForbiddenException());

    await expect(controller.listEvents('Bearer member')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(listEvents).not.toHaveBeenCalled();
  });

  it('guards and streams audit export downloads', async () => {
    const { controller, exportEvents, requirePermission } = createController();
    const setHeader = jest.fn();
    const send = jest.fn();
    const status = jest.fn(() => ({ send }));

    await controller.exportEvents(
      'Bearer admin',
      { format: 'csv', riskLevel: 'high', scope: 'all' },
      { setHeader, status } as never,
    );

    expect(requirePermission).toHaveBeenCalledWith(
      'Bearer admin',
      'audit',
      'read',
    );
    expect(exportEvents).toHaveBeenCalledWith(
      { riskLevel: 'high', scope: 'all' },
      'csv',
    );
    expect(setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/csv; charset=utf-8',
    );
    expect(setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="icedr-audit-2026-08-12.csv"; filename*=UTF-8\'\'icedr-audit-2026-08-12.csv',
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(send).toHaveBeenCalledWith('\uFEFFid,createdAt\r\n');
  });

  it('rejects audit export when admin permission check fails', async () => {
    const { controller, exportEvents, requirePermission } = createController();
    requirePermission.mockRejectedValueOnce(new ForbiddenException());

    await expect(
      controller.exportEvents('Bearer member', { format: 'json' }, {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(exportEvents).not.toHaveBeenCalled();
  });
});
