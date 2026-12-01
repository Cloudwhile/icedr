import { Controller, Get, Headers, Optional } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuardService } from '../../../common/security/admin-guard.service';
import { QueueService } from './queue.service';

@ApiTags('queue')
@Controller('queue')
export class QueueController {
  constructor(
    private readonly queueService: QueueService,
    @Optional() private readonly adminGuard?: AdminGuardService,
  ) {}

  @Get('profile')
  async getProfile(@Headers('authorization') authorization?: string) {
    if (this.adminGuard) {
      await this.adminGuard.requirePermission(
        authorization,
        'settings',
        'read',
      );
    }
    return this.queueService.getProfile();
  }
}
