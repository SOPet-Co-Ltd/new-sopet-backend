import { Args, Context, Field, InputType, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MinLength,
} from 'class-validator';
import { AdminTeamService } from './admin-team.service';
import {
  AdminInvitationType,
  AdminTeamMemberType,
  MyPendingAdminInvitationType,
  VendorAuthPayload,
} from '../../graphql/models/types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Public } from '../../common/decorators/public.decorator';
import {
  AllowSuspendedStore,
  CurrentUser,
  RequireAdminPermission,
  Roles,
} from '../../common/decorators';
import {
  AdminInvitation,
  AdminInvitationPlatformRole,
} from '../../database/entities/admin-invitation.entity';
import { User } from '../../database/entities/user.entity';
import { AuthService } from '../auth/auth.service';
import { mapUserProfile } from '../../graphql/models/mappers';
import { AuthRateLimitGuard } from '../auth/guards/auth-rate-limit.guard';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';

@InputType()
export class InviteAdminInput {
  @Field()
  @IsEmail()
  email!: string;

  @Field(() => String, { nullable: true, defaultValue: 'admin' })
  @IsOptional()
  @IsEnum(AdminInvitationPlatformRole)
  role?: AdminInvitationPlatformRole;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsUUID()
  adminRoleId?: string;
}

@InputType()
export class AcceptAdminInvitationInput {
  @Field()
  @IsNotEmpty()
  @IsString()
  token!: string;

  @Field()
  @IsNotEmpty()
  @IsString()
  @MinLength(8)
  password!: string;

  @Field()
  @IsNotEmpty()
  @IsString()
  @Length(1, 255)
  // Length/IsNotEmpty alone let whitespace-only input (e.g. "   ") through.
  @Matches(/\S/, { message: 'fullName cannot be blank or whitespace-only' })
  fullName!: string;
}

@Resolver()
export class AdminTeamResolver {
  constructor(
    private readonly adminTeamService: AdminTeamService,
    private readonly authService: AuthService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  @Query(() => [AdminTeamMemberType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.read')
  async adminTeamMembers(): Promise<AdminTeamMemberType[]> {
    const members = await this.adminTeamService.listMembers();
    return members.map(mapMember);
  }

  @Query(() => [MyPendingAdminInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async myPendingAdminInvitations(
    @CurrentUser('email') email: string,
  ): Promise<MyPendingAdminInvitationType[]> {
    if (!email) {
      return [];
    }
    const invitations = await this.adminTeamService.findPendingInvitationsForEmail(email);
    return invitations.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      token: inv.token,
      expiresAt: inv.expiresAt.toISOString(),
    }));
  }

  @Query(() => [AdminInvitationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.read')
  async pendingAdminInvitations(): Promise<AdminInvitationType[]> {
    const invitations = await this.adminTeamService.findPendingInvitations();
    return invitations.map((inv) => mapInvitation(inv));
  }

  @Mutation(() => AdminInvitationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.invite')
  async inviteAdmin(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('input') input: InviteAdminInput,
    @Context() context?: GraphqlContext,
  ): Promise<AdminInvitationType> {
    const invitation = await this.adminTeamService.invite(
      input.email,
      adminId,
      input.role ?? AdminInvitationPlatformRole.ADMIN,
      input.adminRoleId,
    );

    // Granting admin-team access is a privilege-escalation action - it must be traceable
    // the same way store/customer/payout privilege changes already are.
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.ADMIN_INVITED,
      resourceType: AuditResourceType.ADMIN_INVITATION,
      resourceId: invitation.id,
      metadata: { email: invitation.email },
      ...getAuditRequestContext(context?.req),
    });

    return mapInvitation(invitation);
  }

  @Mutation(() => AdminInvitationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.invite')
  async revokeAdminInvitation(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('invitationId') invitationId: string,
    @Context() context?: GraphqlContext,
  ): Promise<AdminInvitationType> {
    const invitation = await this.adminTeamService.revokeInvitation(invitationId);

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.ADMIN_INVITATION_REVOKED,
      resourceType: AuditResourceType.ADMIN_INVITATION,
      resourceId: invitation.id,
      metadata: { email: invitation.email },
      ...getAuditRequestContext(context?.req),
    });

    return mapInvitation(invitation);
  }

  @Mutation(() => AdminTeamMemberType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.deactivate')
  async setAdminActive(
    @CurrentUser('id') actorId: string,
    @CurrentUser('email') actorEmail: string | undefined,
    @Args('userId') userId: string,
    @Args('isActive') isActive: boolean,
    @Context() context?: GraphqlContext,
  ): Promise<AdminTeamMemberType> {
    const user = await this.adminTeamService.setAdminActive(actorId, userId, isActive);

    // Enabling/disabling another admin's access is exactly the kind of privilege action
    // the audit log exists for (mirrors setCustomerActive / store suspend-reactivate).
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId,
      actorLabel: actorEmail ?? null,
      action: AuditAction.ADMIN_STATUS_CHANGED,
      resourceType: AuditResourceType.USER,
      resourceId: user.id,
      metadata: { email: user.email, isActive },
      ...getAuditRequestContext(context?.req),
    });

    return mapMember(user);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.team.remove')
  async removeAdminMember(
    @CurrentUser('id') actorId: string,
    @CurrentUser('email') actorEmail: string | undefined,
    @Args('userId') userId: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    const result = await this.adminTeamService.removeAdminMember(actorId, userId);

    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId,
      actorLabel: actorEmail ?? null,
      action: AuditAction.ADMIN_MEMBER_REMOVED,
      resourceType: AuditResourceType.USER,
      resourceId: userId,
      metadata: { email: result.email, mode: result.mode },
      ...getAuditRequestContext(context?.req),
    });

    return true;
  }

  @Query(() => AdminInvitationType)
  @Public()
  async getAdminInvitationByToken(@Args('token') token: string): Promise<AdminInvitationType> {
    const { invitation, userExists } = await this.adminTeamService.previewInvitationByToken(token);
    return mapInvitation(invitation, userExists);
  }

  @Mutation(() => VendorAuthPayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async acceptAdminInvitationAsExistingUser(
    @Args('token') token: string,
    @CurrentUser('id') userId: string,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const user = await this.adminTeamService.acceptInvitationForExistingUser(token, userId);

    await this.auditLogsService.log({
      actorType: AuditActorType.SYSTEM,
      actorId: user.id,
      actorLabel: user.fullName || user.email,
      action: AuditAction.ADMIN_INVITATION_ACCEPTED,
      resourceType: AuditResourceType.USER,
      resourceId: user.id,
      metadata: { email: user.email, method: 'existing_user_token' },
      ...getAuditRequestContext(context?.req),
    });

    const result = await this.authService.switchPortal(userId, 'admin');

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User, result.storeId, result.activeRole),
    };
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async acceptAdminInvitation(
    @Args('input') input: AcceptAdminInvitationInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const user = await this.adminTeamService.acceptInvitation(
      input.token,
      input.password,
      input.fullName,
    );

    // Accepting the invite mints a brand-new admin account - a privilege-escalation event
    // even though it's self-service (token-based), so record it the same way verifyEmail's
    // token-based self-action does (actor is the system, not yet an authenticated admin).
    await this.auditLogsService.log({
      actorType: AuditActorType.SYSTEM,
      actorId: null,
      actorLabel: null,
      action: AuditAction.ADMIN_INVITATION_ACCEPTED,
      resourceType: AuditResourceType.USER,
      resourceId: user.id,
      metadata: { email: user.email, method: 'token' },
      ...getAuditRequestContext(context?.req),
    });

    const result = await this.authService.login(
      {
        email: user.email,
        password: input.password,
      },
      context?.req,
    );

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User),
    };
  }
}

function mapMember(user: User): AdminTeamMemberType {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    isActive: user.isActive,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function mapInvitation(invitation: AdminInvitation, userExists?: boolean): AdminInvitationType {
  return {
    id: invitation.id,
    email: invitation.email,
    status: invitation.status,
    role: invitation.role,
    expiresAt: invitation.expiresAt.toISOString(),
    ...(userExists !== undefined ? { userExists } : {}),
  };
}
