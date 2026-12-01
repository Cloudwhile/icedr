import { Module } from '@nestjs/common';
import { SetupAuthorizationService } from './setup-authorization.service';
import { SetupOperationService } from './setup-operation.service';
import { SetupRateLimitService } from './setup-rate-limit.service';

@Module({
  providers: [
    SetupAuthorizationService,
    SetupOperationService,
    SetupRateLimitService,
  ],
  exports: [
    SetupAuthorizationService,
    SetupOperationService,
    SetupRateLimitService,
  ],
})
export class SetupAuthorizationModule {}
