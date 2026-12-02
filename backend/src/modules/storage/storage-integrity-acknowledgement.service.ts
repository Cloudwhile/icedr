import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StorageIntegrityAcknowledgementRepository } from './storage-integrity-acknowledgement.repository';

@Injectable()
export class StorageIntegrityAcknowledgementService {
  constructor(
    private readonly repository: StorageIntegrityAcknowledgementRepository,
  ) {}

  async acknowledgeResult(
    resultId: string,
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const outcome =
      auditMetadata !== undefined
        ? await this.repository.acknowledgeResult(
            resultId.trim(),
            actorUserId.trim(),
            auditMetadata,
          )
        : await this.repository.acknowledgeResult(
            resultId.trim(),
            actorUserId.trim(),
          );
    if (!outcome) {
      throw new NotFoundException({
        code: 'STORAGE_INTEGRITY_RESULT_NOT_FOUND',
        message: 'Storage integrity result was not found',
      });
    }
    if (outcome.kind === 'invalid-status') {
      throw new BadRequestException({
        code: 'STORAGE_INTEGRITY_RESULT_NOT_ACTIONABLE',
        message:
          'Only mismatched or failed integrity results can be acknowledged',
      });
    }
    return outcome.result;
  }
}
