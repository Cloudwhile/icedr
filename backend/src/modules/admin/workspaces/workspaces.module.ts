import { Module } from '@nestjs/common';
import { AuthCoreModule } from '../../auth/core/auth-core.module';
import { AdminUsersController } from './admin-users.controller';
import { WorkspaceMembersRepository } from './workspace-members.repository';
import { WorkspaceMembersService } from './workspace-members.service';
import { WorkspaceShareSettingsRepository } from './workspace-share-settings.repository';
import { WorkspacesRepository } from './workspaces.repository';
import { WorkspacesController } from './workspaces.controller';
import { WorkspacesService } from './workspaces.service';

@Module({
  imports: [AuthCoreModule],
  controllers: [WorkspacesController, AdminUsersController],
  providers: [
    WorkspacesService,
    WorkspaceMembersService,
    WorkspaceMembersRepository,
    WorkspaceShareSettingsRepository,
    WorkspacesRepository,
  ],
  exports: [
    WorkspacesService,
    WorkspaceMembersService,
    WorkspaceMembersRepository,
    WorkspaceShareSettingsRepository,
    WorkspacesRepository,
  ],
})
export class WorkspacesModule {}
