import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class QueueService {
  constructor(private readonly config: ConfigService) {}

  getProfile() {
    const configured = Boolean(this.config.get<boolean>('redis.configured'));
    return {
      provider: 'Redis',
      implemented: false,
      configured,
      connectionConfigured: configured,
      queues: [] as string[],
    };
  }
}
