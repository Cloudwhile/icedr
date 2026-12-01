import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthService } from './health.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async getHealth(@Res({ passthrough: true }) response?: Response) {
    const result = await this.healthService.getHealth();
    if (result.status !== 'ok' && response) {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
