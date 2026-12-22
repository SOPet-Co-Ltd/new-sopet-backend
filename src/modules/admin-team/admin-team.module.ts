import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../../database/entities/user.entity';
import { AdminInvitation } from '../../database/entities/admin-invitation.entity';
import { AdminRole } from '../../database/entities/admin-role.entity';
import { AdminInvitationService } from './admin-invitation.service';
import { AdminTeamService } from './admin-team.service';
import { AdminTeamResolver } from './admin-team.resolver';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [TypeOrmModule.forFeature([User, AdminInvitation, AdminRole]), AuthModule],
  providers: [AdminInvitationService, AdminTeamService, AdminTeamResolver],
  exports: [AdminInvitationService, AdminTeamService],
})
export class AdminTeamModule {}
