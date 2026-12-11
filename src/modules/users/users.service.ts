import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan, QueryFailedError, IsNull, Not } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Customer } from '../../database/entities/customer.entity';
import { SavedAddress } from '../../database/entities/saved-address.entity';
import {
  SavedPaymentMethod,
  PaymentMethodType,
} from '../../database/entities/saved-payment-method.entity';
import { CustomerRepository } from '../../database/repositories/customer.repository';
import { OtpCode } from '../../database/entities/otp-code.entity';
import { OrdersService } from '../orders/orders.service';
import { normalizeThaiPhoneToLocal } from '../../common/utils/phone.util';
import { isAcceptedOtpCode } from '../../common/utils/otp-code.util';
import {
  decryptCardExpiry,
  decryptCardField,
  encryptCardExpiry,
  encryptCardField,
} from '../../common/utils/card-data-crypto.util';
import { detectCardBrand, isValidLuhn, normalizePan } from '../../common/utils/card-brand.util';
import { UpdateProfileDto, CreateAddressDto, UpdateAddressDto } from './dto';
import { JwtPayload } from '../../common/interfaces';
import { isPendingDeletion, isDeletionRetentionExpired } from '../customers/customer-deletion.util';
import { StorageService } from '../storage/storage.service';
import {
  applyDefaultMarketingInterest,
  MarketingEmailConsentService,
} from '../marketing-email/marketing-email-consent.service';

const BEAM_PSP = 'beam';

export type AddPaymentMethodPlainInput = {
  cardholderName: string;
  pan: string;
  expiryMonth: number;
  expiryYear: number;
  isDefault?: boolean;
};

export type AddEncryptedPaymentMethodInput = {
  cardholderNameEnc: string;
  panEnc: string;
  expiryEnc: string;
  lastFour: string;
  brand: string;
  expiryMonth: number;
  expiryYear: number;
  isDefault?: boolean;
};

interface ReactivationJwtPayload {
  sub: string;
  purpose: 'reactivation';
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,
    @InjectRepository(SavedAddress)
    private addressRepository: Repository<SavedAddress>,
    @InjectRepository(SavedPaymentMethod)
    private paymentMethodRepository: Repository<SavedPaymentMethod>,
    @InjectRepository(OtpCode)
    private otpRepository: Repository<OtpCode>,
    private readonly customerRepo: CustomerRepository,
    private readonly ordersService: OrdersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
    private readonly marketingConsentService: MarketingEmailConsentService,
  ) {}

  // Get customer profile
  async getProfile(customerId: string): Promise<Customer> {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
      relations: ['savedAddresses', 'savedPaymentMethods'],
    });

    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    return customer;
  }

  // Update customer profile
  async updateProfile(customerId: string, updateProfileDto: UpdateProfileDto): Promise<Customer> {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    if (updateProfileDto.fullName !== undefined) {
      customer.fullName = updateProfileDto.fullName;
    }
    if (updateProfileDto.email !== undefined) {
      customer.email = updateProfileDto.email;
    }

    if (updateProfileDto.profilePhotoUrl !== undefined) {
      const trimmedUrl = updateProfileDto.profilePhotoUrl?.trim() || null;
      if (trimmedUrl) {
        this.storageService.assertFolderImageUrl(trimmedUrl, 'profiles');
      }
      customer.profilePhotoUrl = trimmedUrl;
    }

    if (updateProfileDto.dateOfBirth !== undefined) {
      const trimmedDate = updateProfileDto.dateOfBirth?.trim() || null;
      if (trimmedDate) {
        this.assertValidDateOfBirth(trimmedDate);
      }
      customer.dateOfBirth = trimmedDate;
    }

    if (updateProfileDto.marketingEmailOptIn !== undefined) {
      return this.marketingConsentService.applyProfileOptInChange(
        customer,
        updateProfileDto.marketingEmailOptIn,
      );
    }

    applyDefaultMarketingInterest(customer);
    return this.customerRepository.save(customer);
  }

  private assertValidDateOfBirth(value: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException({
        code: 'INVALID_DATE_OF_BIRTH',
        message: 'รูปแบบวันเกิดไม่ถูกต้อง',
      });
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException({
        code: 'INVALID_DATE_OF_BIRTH',
        message: 'วันเกิดไม่ถูกต้อง',
      });
    }

    const today = new Date();
    const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (date.getTime() > todayUtc) {
      throw new BadRequestException({
        code: 'INVALID_DATE_OF_BIRTH',
        message: 'วันเกิดต้องไม่เป็นวันในอนาคต',
      });
    }

    if (year < 1900) {
      throw new BadRequestException({
        code: 'INVALID_DATE_OF_BIRTH',
        message: 'วันเกิดไม่ถูกต้อง',
      });
    }
  }

  async changeCustomerPhone(
    customerId: string,
    newPhone: string,
    code: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    customer: Customer;
  }> {
    const normalizedNewPhone = normalizeThaiPhoneToLocal(newPhone);

    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    if (normalizedNewPhone === normalizeThaiPhoneToLocal(customer.phone)) {
      throw new BadRequestException({
        code: 'PHONE_UNCHANGED',
        message: 'New phone number is the same as the current phone number',
      });
    }

    const existing = await this.customerRepo.findOtherActiveByPhone(normalizedNewPhone, customerId);
    if (existing) {
      throw new ConflictException({
        code: 'PHONE_ALREADY_EXISTS',
        message: 'Phone number is already in use',
      });
    }

    const otp = await this.otpRepository.findOne({
      where: {
        phone: normalizedNewPhone,
        isUsed: false,
        expiresAt: MoreThan(new Date()),
      },
      order: { createdAt: 'DESC' },
    });

    const hmacSecret = this.configService.get<string>('otp.hmacSecret');
    const accepted =
      !!otp &&
      !!hmacSecret &&
      isAcceptedOtpCode(
        otp.code,
        code,
        hmacSecret,
        this.configService.get<string>('otp.bypassCode'),
      );

    if (!otp || !accepted) {
      throw new UnauthorizedException({
        code: 'INVALID_OTP',
        message: 'Invalid or expired OTP code',
      });
    }

    otp.isUsed = true;
    await this.otpRepository.save(otp);

    const oldPhone = customer.phone;
    customer.phone = normalizedNewPhone;
    await this.customerRepository.save(customer);

    await this.ordersService.mergeGuestOrders(customerId, oldPhone);
    await this.ordersService.mergeGuestOrders(customerId, normalizedNewPhone);

    const { accessToken, refreshToken } = await this.generateTokens({
      sub: customer.id,
      phone: customer.phone,
      role: 'customer',
      ver: customer.tokenVersion ?? 0,
    });

    return { accessToken, refreshToken, customer };
  }

  // Get all saved addresses
  async getAddresses(customerId: string): Promise<SavedAddress[]> {
    return this.addressRepository.find({
      where: { customerId },
      order: { isDefault: 'DESC', createdAt: 'DESC' },
    });
  }

  // Create new address
  async createAddress(
    customerId: string,
    createAddressDto: CreateAddressDto,
  ): Promise<SavedAddress> {
    // If this is set as default, unset other default addresses
    if (createAddressDto.isDefault) {
      await this.addressRepository.update({ customerId, isDefault: true }, { isDefault: false });
    }

    const amphoe = createAddressDto.amphoe ?? createAddressDto.city;
    if (!amphoe) {
      throw new BadRequestException({
        code: 'INVALID_ADDRESS',
        message: 'amphoe is required',
      });
    }

    const address = this.addressRepository.create({
      customerId,
      label: createAddressDto.label,
      fullName: createAddressDto.recipientName,
      phone: normalizeThaiPhoneToLocal(createAddressDto.recipientPhone),
      addressLine1: createAddressDto.addressLine1,
      addressLine2: createAddressDto.addressLine2 ?? null,
      tumbon: createAddressDto.tumbon ?? null,
      amphoe,
      district: amphoe,
      province: createAddressDto.province,
      postalCode: createAddressDto.postalCode,
      isDefault: createAddressDto.isDefault ?? false,
    });

    return this.addressRepository.save(address);
  }

  // Update address
  async updateAddress(
    customerId: string,
    addressId: string,
    updateAddressDto: UpdateAddressDto,
  ): Promise<SavedAddress> {
    const address = await this.addressRepository.findOne({
      where: { id: addressId, customerId },
    });

    if (!address) {
      throw new NotFoundException({
        code: 'ADDRESS_NOT_FOUND',
        message: 'Address not found',
      });
    }

    // If setting as default, unset other defaults
    if (updateAddressDto.isDefault) {
      await this.addressRepository.update({ customerId, isDefault: true }, { isDefault: false });
    }

    const amphoe = updateAddressDto.amphoe ?? updateAddressDto.city ?? address.amphoe;

    Object.assign(address, {
      ...updateAddressDto,
      fullName: updateAddressDto.recipientName ?? address.fullName,
      phone: updateAddressDto.recipientPhone
        ? normalizeThaiPhoneToLocal(updateAddressDto.recipientPhone)
        : address.phone,
      addressLine1: updateAddressDto.addressLine1 ?? address.addressLine1,
      addressLine2:
        updateAddressDto.addressLine2 !== undefined
          ? updateAddressDto.addressLine2
          : address.addressLine2,
      tumbon: updateAddressDto.tumbon !== undefined ? updateAddressDto.tumbon : address.tumbon,
      amphoe,
      district: amphoe,
      province: updateAddressDto.province ?? address.province,
      postalCode: updateAddressDto.postalCode ?? address.postalCode,
      label: updateAddressDto.label ?? address.label,
      isDefault: updateAddressDto.isDefault ?? address.isDefault,
    });
    return this.addressRepository.save(address);
  }

  // Delete address
  async deleteAddress(customerId: string, addressId: string): Promise<void> {
    const address = await this.addressRepository.findOne({
      where: { id: addressId, customerId },
    });

    if (!address) {
      throw new NotFoundException({
        code: 'ADDRESS_NOT_FOUND',
        message: 'Address not found',
      });
    }

    await this.addressRepository.softDelete(addressId);
  }

  // Set default address
  async setDefaultAddress(customerId: string, addressId: string): Promise<SavedAddress> {
    const address = await this.addressRepository.findOne({
      where: { id: addressId, customerId },
    });

    if (!address) {
      throw new NotFoundException({
        code: 'ADDRESS_NOT_FOUND',
        message: 'Address not found',
      });
    }

    // Unset other default addresses
    await this.addressRepository.update({ customerId, isDefault: true }, { isDefault: false });

    address.isDefault = true;
    return this.addressRepository.save(address);
  }

  async getPaymentMethods(customerId: string): Promise<SavedPaymentMethod[]> {
    return this.paymentMethodRepository.find({
      where: {
        customerId,
        psp: BEAM_PSP,
        deletedAt: IsNull(),
        panEnc: Not(IsNull()),
      },
      order: { isDefault: 'DESC', createdAt: 'DESC' },
    });
  }

  /** Decrypt vaulted card fields for charge-time Beam tokenization only. */
  decryptSavedCardForCharge(method: SavedPaymentMethod): {
    cardholderName: string;
    pan: string;
    expiryMonth: number;
    expiryYear: number;
  } {
    if (!method.panEnc || !method.cardholderNameEnc || !method.expiryEnc) {
      throw new BadRequestException({
        code: 'SAVED_CARD_UNAVAILABLE',
        message: 'This saved card cannot be used. Please add the card again.',
      });
    }
    const expiry = decryptCardExpiry(method.expiryEnc);
    return {
      cardholderName: decryptCardField(method.cardholderNameEnc),
      pan: decryptCardField(method.panEnc),
      expiryMonth: expiry.month,
      expiryYear: expiry.year,
    };
  }

  private assertValidCardInput(input: AddPaymentMethodPlainInput): {
    cardholderName: string;
    pan: string;
    lastFour: string;
    brand: string;
    expiryMonth: number;
    expiryYear: number;
  } {
    const cardholderName = input.cardholderName.trim();
    if (!cardholderName) {
      throw new BadRequestException({
        code: 'CARDHOLDER_NAME_REQUIRED',
        message: 'Cardholder name is required',
      });
    }
    const pan = normalizePan(input.pan);
    if (!isValidLuhn(pan)) {
      throw new BadRequestException({
        code: 'INVALID_CARD_NUMBER',
        message: 'Card number is invalid',
      });
    }
    if (input.expiryMonth < 1 || input.expiryMonth > 12) {
      throw new BadRequestException({
        code: 'INVALID_CARD_EXPIRY',
        message: 'Card expiry month is invalid',
      });
    }
    const now = new Date();
    const expiryYear = input.expiryYear < 100 ? 2000 + input.expiryYear : input.expiryYear;
    if (
      expiryYear < now.getFullYear() ||
      (expiryYear === now.getFullYear() && input.expiryMonth < now.getMonth() + 1)
    ) {
      throw new BadRequestException({
        code: 'CARD_EXPIRED',
        message: 'Card is expired',
      });
    }
    return {
      cardholderName,
      pan,
      lastFour: pan.slice(-4),
      brand: detectCardBrand(pan),
      expiryMonth: input.expiryMonth,
      expiryYear,
    };
  }

  private resolveShouldBeDefault(
    existingMethods: SavedPaymentMethod[],
    isDefault?: boolean,
  ): boolean {
    const isFirstCard = existingMethods.length === 0;
    const hasDefault = existingMethods.some((method) => method.isDefault);
    return isFirstCard || Boolean(isDefault) || !hasDefault;
  }

  private async clearDefaultPaymentMethods(customerId: string): Promise<void> {
    await this.paymentMethodRepository.update(
      { customerId, isDefault: true },
      { isDefault: false },
    );
  }

  private async softDeleteLegacyOmiseMethods(customerId: string): Promise<void> {
    await this.paymentMethodRepository.softDelete({
      customerId,
      psp: IsNull(),
      deletedAt: IsNull(),
    });
    await this.paymentMethodRepository.softDelete({
      customerId,
      psp: 'omise',
      deletedAt: IsNull(),
    });
  }

  private async findActivePaymentMethodByDetails(
    customerId: string,
    details: {
      lastFour: string;
      brand: string;
      expiryMonth: number;
      expiryYear: number;
    },
  ): Promise<SavedPaymentMethod | null> {
    return this.paymentMethodRepository
      .createQueryBuilder('method')
      .where('method.customerId = :customerId', { customerId })
      .andWhere('method.psp = :psp', { psp: BEAM_PSP })
      .andWhere('method.panEnc IS NOT NULL')
      .andWhere('method.lastFour = :lastFour', { lastFour: details.lastFour })
      .andWhere('LOWER(method.brand) = LOWER(:brand)', { brand: details.brand })
      .andWhere('method.expiryMonth = :expiryMonth', { expiryMonth: details.expiryMonth })
      .andWhere('method.expiryYear = :expiryYear', { expiryYear: details.expiryYear })
      .getOne();
  }

  private async findRestorablePaymentMethodByDetails(
    customerId: string,
    details: {
      lastFour: string;
      brand: string;
      expiryMonth: number;
      expiryYear: number;
    },
  ): Promise<SavedPaymentMethod | null> {
    const byDetails = await this.paymentMethodRepository
      .createQueryBuilder('method')
      .withDeleted()
      .where('method.customerId = :customerId', { customerId })
      .andWhere('method.psp = :psp', { psp: BEAM_PSP })
      .andWhere('method.panEnc IS NOT NULL')
      .andWhere('method.lastFour = :lastFour', { lastFour: details.lastFour })
      .andWhere('LOWER(method.brand) = LOWER(:brand)', { brand: details.brand })
      .andWhere('method.expiryMonth = :expiryMonth', { expiryMonth: details.expiryMonth })
      .andWhere('method.expiryYear = :expiryYear', { expiryYear: details.expiryYear })
      .getOne();

    return byDetails?.deletedAt ? byDetails : null;
  }

  async addPaymentMethod(
    customerId: string,
    input: AddPaymentMethodPlainInput,
  ): Promise<SavedPaymentMethod> {
    const validated = this.assertValidCardInput(input);
    return this.persistEncryptedPaymentMethod(customerId, {
      cardholderNameEnc: encryptCardField(validated.cardholderName),
      panEnc: encryptCardField(validated.pan),
      expiryEnc: encryptCardExpiry({
        month: validated.expiryMonth,
        year: validated.expiryYear,
      }),
      lastFour: validated.lastFour,
      brand: validated.brand,
      expiryMonth: validated.expiryMonth,
      expiryYear: validated.expiryYear,
      isDefault: input.isDefault,
    });
  }

  /** Persist already-encrypted card fields (e.g. from payments.save_card_payload). */
  async persistEncryptedPaymentMethod(
    customerId: string,
    input: AddEncryptedPaymentMethodInput,
  ): Promise<SavedPaymentMethod> {
    const existingMethods = await this.paymentMethodRepository.find({
      where: { customerId, psp: BEAM_PSP, panEnc: Not(IsNull()) },
    });
    const shouldBeDefault = this.resolveShouldBeDefault(existingMethods, input.isDefault);

    const cardDetails = {
      lastFour: input.lastFour,
      brand: input.brand.toLowerCase(),
      expiryMonth: input.expiryMonth,
      expiryYear: input.expiryYear,
    };

    const existingActive = await this.findActivePaymentMethodByDetails(customerId, cardDetails);
    if (existingActive) {
      throw new ConflictException({
        code: 'PAYMENT_METHOD_ALREADY_EXISTS',
        message: 'This payment method already exists',
      });
    }

    await this.softDeleteLegacyOmiseMethods(customerId);

    const restorableMethod = await this.findRestorablePaymentMethodByDetails(
      customerId,
      cardDetails,
    );
    if (restorableMethod) {
      await this.paymentMethodRepository.restore(restorableMethod.id);
      if (shouldBeDefault) {
        await this.clearDefaultPaymentMethods(customerId);
      }

      restorableMethod.psp = BEAM_PSP;
      restorableMethod.pspCardToken = null;
      restorableMethod.omiseCardToken = null;
      restorableMethod.cardFingerprint = null;
      restorableMethod.cardholderNameEnc = input.cardholderNameEnc;
      restorableMethod.panEnc = input.panEnc;
      restorableMethod.expiryEnc = input.expiryEnc;
      restorableMethod.lastFour = cardDetails.lastFour;
      restorableMethod.brand = cardDetails.brand;
      restorableMethod.expiryMonth = cardDetails.expiryMonth;
      restorableMethod.expiryYear = cardDetails.expiryYear;
      restorableMethod.isDefault = shouldBeDefault;
      restorableMethod.deletedAt = null;

      return this.paymentMethodRepository.save(restorableMethod);
    }

    if (shouldBeDefault) {
      await this.clearDefaultPaymentMethods(customerId);
    }

    const method = this.paymentMethodRepository.create({
      customerId,
      type: PaymentMethodType.CREDIT_CARD,
      psp: BEAM_PSP,
      pspCardToken: null,
      omiseCardToken: null,
      cardFingerprint: null,
      cardholderNameEnc: input.cardholderNameEnc,
      panEnc: input.panEnc,
      expiryEnc: input.expiryEnc,
      lastFour: cardDetails.lastFour,
      brand: cardDetails.brand,
      expiryMonth: cardDetails.expiryMonth,
      expiryYear: cardDetails.expiryYear,
      isDefault: shouldBeDefault,
    });

    try {
      return await this.paymentMethodRepository.save(method);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        const existing = await this.findActivePaymentMethodByDetails(customerId, cardDetails);
        if (existing) {
          throw new ConflictException({
            code: 'PAYMENT_METHOD_ALREADY_EXISTS',
            message: 'This payment method already exists',
          });
        }
      }

      throw error;
    }
  }

  async deletePaymentMethod(customerId: string, methodId: string): Promise<void> {
    const method = await this.paymentMethodRepository.findOne({
      where: { id: methodId, customerId },
    });
    if (!method) {
      throw new NotFoundException({
        code: 'PAYMENT_METHOD_NOT_FOUND',
        message: 'Payment method not found',
      });
    }

    const wasDefault = method.isDefault;
    await this.paymentMethodRepository.softDelete(methodId);

    const remaining = await this.paymentMethodRepository.find({
      where: { customerId, psp: BEAM_PSP, panEnc: Not(IsNull()) },
      order: { createdAt: 'ASC' },
    });

    if (remaining.length > 0 && (wasDefault || !remaining.some((item) => item.isDefault))) {
      await this.paymentMethodRepository.update(
        { customerId, isDefault: true },
        { isDefault: false },
      );
      remaining[0].isDefault = true;
      await this.paymentMethodRepository.save(remaining[0]);
    }
  }

  async setDefaultPaymentMethod(customerId: string, methodId: string): Promise<SavedPaymentMethod> {
    const method = await this.paymentMethodRepository.findOne({
      where: { id: methodId, customerId },
    });
    if (!method) {
      throw new NotFoundException({
        code: 'PAYMENT_METHOD_NOT_FOUND',
        message: 'Payment method not found',
      });
    }

    await this.paymentMethodRepository.update(
      { customerId, isDefault: true },
      { isDefault: false },
    );

    method.isDefault = true;
    return this.paymentMethodRepository.save(method);
  }

  async requestAccountDeletion(customerId: string): Promise<void> {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: 'Customer not found',
      });
    }

    if (customer.deletionRequestedAt) {
      throw new BadRequestException({
        code: 'DELETION_ALREADY_REQUESTED',
        message: 'Account deletion has already been requested',
      });
    }

    customer.isActive = false;
    customer.deletionRequestedAt = new Date();
    await this.customerRepository.save(customer);
  }

  async reactivateAccount(reactivationToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    customer: Customer;
  }> {
    let payload: ReactivationJwtPayload;
    try {
      payload = this.jwtService.verify<ReactivationJwtPayload>(reactivationToken);
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_REACTIVATION_TOKEN',
        message: 'Invalid or expired reactivation token',
      });
    }

    if (payload.purpose !== 'reactivation' || !payload.sub) {
      throw new UnauthorizedException({
        code: 'INVALID_REACTIVATION_TOKEN',
        message: 'Invalid or expired reactivation token',
      });
    }

    const customer = await this.customerRepository.findOne({
      where: { id: payload.sub },
    });

    if (!customer || !isPendingDeletion(customer)) {
      throw new BadRequestException({
        code: 'ACCOUNT_NOT_PENDING_DELETION',
        message: 'Account is not pending deletion',
      });
    }

    if (isDeletionRetentionExpired(customer.deletionRequestedAt!)) {
      await this.finalizeExpiredDeletion(customer);
      throw new BadRequestException({
        code: 'DELETION_RETENTION_EXPIRED',
        message: 'Account deletion grace period has expired',
      });
    }

    customer.deletionRequestedAt = null;
    customer.isActive = true;
    customer.lastLoginAt = new Date();
    await this.customerRepository.save(customer);

    const { accessToken, refreshToken } = await this.generateTokens({
      sub: customer.id,
      phone: customer.phone,
      role: 'customer',
      ver: customer.tokenVersion ?? 0,
    });

    return { accessToken, refreshToken, customer };
  }

  async finalizeExpiredDeletion(customer: Customer): Promise<void> {
    await this.customerRepo.finalizeDeletion(customer.id);
  }

  private async generateTokens(
    payload: Omit<JwtPayload, 'type'>,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const signOptions = {
      issuer: this.configService.get<string>('jwt.issuer'),
      audience: this.configService.get<string>('jwt.audience'),
    };
    const tokenPayload = { ...payload, ver: payload.ver ?? 0 };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        { ...tokenPayload, type: 'access' },
        {
          ...signOptions,
          expiresIn: this.configService.get<string>('jwt.accessTokenExpiresIn'),
        },
      ),
      this.jwtService.signAsync(
        { ...tokenPayload, type: 'refresh' },
        {
          ...signOptions,
          expiresIn: this.configService.get<string>('jwt.refreshTokenExpiresIn'),
        },
      ),
    ]);

    return { accessToken, refreshToken };
  }
}
