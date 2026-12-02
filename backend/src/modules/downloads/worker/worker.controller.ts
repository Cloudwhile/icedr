import { Controller, Get, Headers } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { WorkerService } from './worker.service';

@ApiTags('worker')
@Controller('worker')
export class WorkerController {
  constructor(
    private readonly workerService: WorkerService,
    private readonly adminGuard: AdminGuardService,
  ) {}

  @Get('capabilities')
  async getCapabilities(@Headers('authorization') authorization?: string) {
    await this.adminGuard.requirePermission(authorization, 'settings', 'read');
    return this.workerService.getCapabilities();
  }
}
