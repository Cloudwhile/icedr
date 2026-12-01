import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { FileNodesService } from './file-nodes.service';

const RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const INITIAL_SWEEP_DELAY_MS = 60 * 1000;

@Injectable()
export class FileRetentionSweeperService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(FileRetentionSweeperService.name);
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly fileNodesService: FileNodesService) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      Boolean(process.env.JEST_WORKER_ID)
    ) {
      return;
    }
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      void this.sweepOnce();
    }, INITIAL_SWEEP_DELAY_MS);
    this.initialTimer.unref();

    this.intervalTimer = setInterval(() => {
      void this.sweepOnce();
    }, RETENTION_SWEEP_INTERVAL_MS);
    this.intervalTimer.unref();
  }

  onModuleDestroy() {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  async sweepOnce() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.fileNodesService.runRetentionSweep();
      if (result.deletedTrashNodes > 0 || result.prunedVersionObjects > 0) {
        this.logger.log(
          `Retention sweep completed: deletedTrashNodes=${result.deletedTrashNodes}, prunedVersionObjects=${result.prunedVersionObjects}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Scheduled retention sweep failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
