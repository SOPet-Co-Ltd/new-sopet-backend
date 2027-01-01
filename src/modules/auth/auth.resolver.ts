import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';
import { Public, CurrentUser, Roles, AllowSuspendedStore } from '../../common/decorators';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AuthRateLimitGuard } from './guards/auth-rate-limit.guard';
import {
  CustomerAuthPayload,
  CustomerExistsByPhonePayload,
  VendorAuthPayload,
  AuthTokens,
  MeResult,
  MessagePayload,
  PasswordResetTokenStatusType,
  SendCustomerOtpPayload,
  UserProfile,
} from '../../graphql/models/types';
import { mapCustomerProfile, mapUserProfile } from '../../graphql/models/mappers';
import { Customer } from '../../database/entities/customer.entity';
import { User, UserRole } from '../../database/entities/user.entity';
import {
  CustomerExistsByPhoneInput,
  RefreshTokenInput,
  SendCustomerOtpInput,
  VendorLoginInput,
  VerifyCustomerOtpInput,
  SwitchPortalInput,
  SwitchStoreInput,
  UpdateUserProfileInput,
  ChangePasswordInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
  VerifyEmailInput,
} from './auth.inputs';

@Resolver()
export class AuthResolver {
  constructor(private readonly authService: AuthService) {}

  @Query(() => MeResult)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer', 'vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async me(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId?: string,
  ): Promise<MeResult> {
    const result = await this.authService.getMe(userId, role);

    if (result.customer) {
      return {
        customer: mapCustomerProfile(result.customer),
      };
    }

    if (result.user) {
      return {
        user: mapUserProfile(result.user, storeId, role),
      };
    }

    return {};
  }

  @Query(() => CustomerExistsByPhonePayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async customerExistsByPhone(
    @Args('input') input: CustomerExistsByPhoneInput,
  ): Promise<CustomerExistsByPhonePayload> {
    return this.authService.customerExistsByPhone(input.phone);
  }

  @Mutation(() => SendCustomerOtpPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async sendCustomerOtp(
    @Args('input') input: SendCustomerOtpInput,
  ): Promise<SendCustomerOtpPayload> {
    return this.authService.sendOtp({ phone: input.phone });
  }

  @Mutation(() => CustomerAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async verifyCustomerOtp(
    @Args('input') input: VerifyCustomerOtpInput,
  ): Promise<CustomerAuthPayload> {
    const result = await this.authService.verifyOtp({
      phone: input.phone,
      code: input.code,
      sessionId: input.sessionId,
    });

    if (result.pendingDeletion) {
      return {
        pendingDeletion: true,
        reactivationToken: result.reactivationToken,
        customer: mapCustomerProfile(result.customer as Customer),
      };
    }

    return {
      tokens: {
        accessToken: result.accessToken!,
        refreshToken: result.refreshToken!,
      },
      customer: mapCustomerProfile(result.customer as Customer),
      pendingDeletion: false,
    };
  }

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async vendorLogin(
    @Args('input') input: VendorLoginInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const result = await this.authService.login(
      {
        email: input.email,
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

  @Mutation(() => VendorAuthPayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async adminLogin(
    @Args('input') input: VendorLoginInput,
    @Context() context?: GraphqlContext,
  ): Promise<VendorAuthPayload> {
    const result = await this.authService.login(
      {
        email: input.email,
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

  @Mutation(() => AuthTokens)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async refreshToken(@Args('input') input: RefreshTokenInput): Promise<AuthTokens> {
    return this.authService.refreshToken(input.refreshToken);
  }

  @Mutation(() => VendorAuthPayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async switchPortal(
    @CurrentUser('id') userId: string,
    @Args('input') input: SwitchPortalInput,
  ): Promise<VendorAuthPayload> {
    const result = await this.authService.switchPortal(userId, input.portal, input.storeId);

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User, result.storeId, result.activeRole),
    };
  }

  @Mutation(() => VendorAuthPayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async switchStore(
    @CurrentUser('id') userId: string,
    @Args('input') input: SwitchStoreInput,
  ): Promise<VendorAuthPayload> {
    const result = await this.authService.switchStore(userId, input.storeId);

    return {
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      user: mapUserProfile(result.user as User, input.storeId, UserRole.VENDOR),
    };
  }

  @Mutation(() => UserProfile)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async updateUserProfile(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @CurrentUser('storeId') storeId: string | undefined,
    @Args('input') input: UpdateUserProfileInput,
  ): Promise<UserProfile> {
    const user = await this.authService.updateUserProfile(userId, input);
    return mapUserProfile(user, storeId, role);
  }

  @Mutation(() => MessagePayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor', 'admin', 'admin_staff')
  @AllowSuspendedStore()
  async changePassword(
    @CurrentUser('id') userId: string,
    @Args('input') input: ChangePasswordInput,
  ): Promise<MessagePayload> {
    await this.authService.changePassword(userId, input.currentPassword, input.newPassword);
    return { message: 'Password updated successfully' };
  }

  @Mutation(() => MessagePayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async requestPasswordReset(
    @Args('input') input: RequestPasswordResetInput,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.requestPasswordReset(input.email, context?.req);
  }

  @Mutation(() => MessagePayload)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async resetPassword(@Args('input') input: ResetPasswordInput): Promise<MessagePayload> {
    return this.authService.resetPassword(input.token, input.newPassword);
  }

  @Query(() => PasswordResetTokenStatusType)
  @Public()
  @UseGuards(AuthRateLimitGuard)
  async getPasswordResetTokenStatus(
    @Args('token') token: string,
  ): Promise<PasswordResetTokenStatusType> {
    return this.authService.getPasswordResetTokenStatus(token);
  }

  @Mutation(() => MessagePayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminTriggerVendorPasswordReset(
    @Args('vendorId') vendorId: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.adminTriggerVendorPasswordReset(
      vendorId,
      {
        id: adminId,
        fullName: adminEmail,
      },
      context?.req,
    );
  }

  @Mutation(() => MessagePayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminResendVendorEmailVerification(
    @Args('vendorId') vendorId: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.adminResendVendorEmailVerification(
      vendorId,
      {
        id: adminId,
        fullName: adminEmail,
      },
      context?.req,
    );
  }

  @Mutation(() => MessagePayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminVerifyVendorEmail(
    @Args('vendorId') vendorId: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail?: string,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.adminVerifyVendorEmail(
      vendorId,
      {
        id: adminId,
        fullName: adminEmail,
      },
      context?.req,
    );
  }

  @Mutation(() => MessagePayload)
  @Public()
  async verifyEmail(
    @Args('input') input: VerifyEmailInput,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.verifyEmail(input.token, context?.req);
  }

  @Mutation(() => MessagePayload)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('vendor')
  @AllowSuspendedStore()
  async resendEmailVerification(
    @CurrentUser('id') userId: string,
    @Context() context?: GraphqlContext,
  ): Promise<MessagePayload> {
    return this.authService.resendEmailVerification(userId, context?.req);
  }
}
