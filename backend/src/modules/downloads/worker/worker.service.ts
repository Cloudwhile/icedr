import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '../../storage/storage.service';

@Injectable()
export class WorkerService {
  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly storageService?: StorageService,
  ) {}

  async getCapabilities() {
    const queueConfigured = Boolean(
      this.config.get<boolean>('redis.configured'),
    );
    const storageConfigured = this.storageService
      ? await this.storageService.distributedStorageEnabled()
      : Boolean(this.config.get<string>('storage.endpoint'));

    return {
      configured: queueConfigured && storageConfigured,
      tasks:
        queueConfigured && storageConfigured
          ? ['thumbnail', 'scan', 'cleanup']
          : [],
      consumesFrom: 'Redis',
      processesObjectsIn: 'MinIO / S3 / R2',
    };
  }
}
