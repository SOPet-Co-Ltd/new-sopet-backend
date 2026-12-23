import { Field, Float, InputType, Int } from '@nestjs/graphql';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PromotionType } from '../../database/entities/promotion.entity';

/** Per-line and BxGy unit-expansion ceiling (public validatePromotion DoS guard). */
export const MAX_VALIDATE_PROMOTION_LINE_QUANTITY = 999;
/** Max cart lines accepted on validatePromotion. */
export const MAX_VALIDATE_PROMOTION_LINES = 100;
/** Max promotion targets on validatePromotions batch (ADR Decision 6 / NFR ≤20). */
export const MAX_VALIDATE_PROMOTIONS_TARGETS = 20;

@ValidatorConstraint({ name: 'atLeastOneIdOrCode', async: false })
export class AtLeastOneIdOrCodeConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const obj = args.object as { id?: string; code?: string };
    const hasId = typeof obj.id === 'string' && obj.id.trim().length > 0;
    const hasCode = typeof obj.code === 'string' && obj.code.trim().length > 0;
    return hasId || hasCode;
  }

  defaultMessage(): string {
    return 'Either id or code must be provided';
  }
}

@InputType()
export class ValidatePromotionLineInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  @IsUUID()
  productId!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  @Max(MAX_VALIDATE_PROMOTION_LINE_QUANTITY)
  quantity!: number;

  @Field(() => Float)
  @IsNumber()
  @Min(0)
  unitPrice!: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  storeId?: string;
}

@InputType()
export class ValidatePromotionInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  code!: string;

  @Field(() => Float)
  @IsNumber()
  @Min(0)
  subtotal!: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @Field(() => [ValidatePromotionLineInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_VALIDATE_PROMOTION_LINES)
  @ValidateNested({ each: true })
  @Type(() => ValidatePromotionLineInput)
  lines?: ValidatePromotionLineInput[];

  /** Eligible base for shipping-type promotions (free/fixed/percentage shipping discount). */
  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  /** Guest checkout phone for usagePerCustomer preview (ignored when JWT customerId is present). */
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  guestPhone?: string;
}

@InputType()
export class ValidatePromotionsTargetInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  id?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  code?: string;

  /**
   * Always-present hook so at-least-one-of runs when both id and code are omitted
   * (`@IsOptional` would otherwise skip validators on undefined fields).
   */
  @Validate(AtLeastOneIdOrCodeConstraint)
  private readonly _atLeastOneIdOrCode: boolean = true;
}

@InputType()
export class PreviewStoreShippingFeeInput {
  @Field()
  @IsUUID()
  storeId!: string;

  @Field(() => Float)
  @IsNumber()
  @Min(0)
  shippingFee!: number;
}

@InputType()
export class PreviewStackedPromotionsInput {
  @Field(() => Float)
  @IsNumber()
  @Min(0)
  subtotal!: number;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  platformPromotionCodes?: string[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  storePromotionCodes?: string[];

  @Field(() => [ValidatePromotionLineInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_VALIDATE_PROMOTION_LINES)
  @ValidateNested({ each: true })
  @Type(() => ValidatePromotionLineInput)
  lines?: ValidatePromotionLineInput[];

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  @Field(() => [PreviewStoreShippingFeeInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PreviewStoreShippingFeeInput)
  storeShippingFees?: PreviewStoreShippingFeeInput[];

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  guestPhone?: string;
}

@InputType()
export class ValidatePromotionsInput {
  @Field(() => [ValidatePromotionsTargetInput])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_VALIDATE_PROMOTIONS_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => ValidatePromotionsTargetInput)
  promotions!: ValidatePromotionsTargetInput[];

  @Field(() => Float)
  @IsNumber()
  @Min(0)
  subtotal!: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  storeId?: string;

  @Field(() => [ValidatePromotionLineInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_VALIDATE_PROMOTION_LINES)
  @ValidateNested({ each: true })
  @Type(() => ValidatePromotionLineInput)
  lines?: ValidatePromotionLineInput[];

  /** Eligible base for shipping-type promotions (free/fixed/percentage shipping discount). */
  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;
}

@InputType()
export class CreatePromotionInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, 50)
  code!: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  description?: string;

  @Field(() => String)
  @IsEnum(PromotionType)
  type!: PromotionType;

  @Field(() => Float)
  @IsNumber()
  @Min(0, { message: 'มูลค่าส่วนลดต้องไม่ต่ำกว่า 0' })
  discountValue!: number;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'ยอดซื้อขั้นต่ำต้องไม่ต่ำกว่า 0' })
  minPurchaseAmount?: number;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'ส่วนลดสูงสุดต้องไม่ต่ำกว่า 0' })
  maxDiscountAmount?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'จำกัดการใช้ทั้งหมดต้องไม่ต่ำกว่า 0' })
  usageLimit?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'จำนวนครั้งต่อลูกค้าต้องไม่ต่ำกว่า 0' })
  usagePerCustomer?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  showInPromotionList?: boolean;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  priority?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  conditions?: string;

  @Field({ nullable: true })
  @IsOptional()
  startsAt?: Date;

  @Field({ nullable: true })
  @IsOptional()
  expiresAt?: Date;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  storeId?: string;
}

@InputType()
export class UpdatePromotionInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 50)
  code?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  name?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  description?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsEnum(PromotionType)
  type?: PromotionType;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'มูลค่าส่วนลดต้องไม่ต่ำกว่า 0' })
  discountValue?: number;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'ยอดซื้อขั้นต่ำต้องไม่ต่ำกว่า 0' })
  minPurchaseAmount?: number;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'ส่วนลดสูงสุดต้องไม่ต่ำกว่า 0' })
  maxDiscountAmount?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'จำกัดการใช้ทั้งหมดต้องไม่ต่ำกว่า 0' })
  usageLimit?: number;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'จำนวนครั้งต่อลูกค้าต้องไม่ต่ำกว่า 0' })
  usagePerCustomer?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  showInPromotionList?: boolean;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsNumber()
  priority?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  conditions?: string;

  @Field({ nullable: true })
  @IsOptional()
  startsAt?: Date;

  @Field({ nullable: true })
  @IsOptional()
  expiresAt?: Date;
}
