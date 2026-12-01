import { Module } from '@nestjs/common';
import { AuthCoreModule } from '../../auth/core/auth-core.module';
import { StorageModule } from '../../storage/storage.module';
import { QueueModule } from '../queue/queue.module';
import { WorkerController } from './worker.controller';
import { WorkerService } from './worker.service';

@Module({
  imports: [AuthCoreModule, StorageModule, QueueModule],
  controllers: [WorkerController],
  providers: [WorkerService],
})
export class WorkerModule {}
