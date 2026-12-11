import { Field, InputType, Int } from '@nestjs/graphql';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';
import { MarketingCampaignAudience } from '../../database/entities/enums/marketing-email.enums';
@InputType()
export class MarketingSegmentFilterInput {
  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  registeredWithinDays?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  hasPaidOrder?: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  neverOrdered?: boolean;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  customerIds?: string[];
}

@InputType()
export class CreateMarketingEmailCampaignInput {
  @Field()
  @IsString()
  @Length(1, 255)
  name!: string;

  @Field()
  @IsString()
  @Length(1, 500)
  subject!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  previewText?: string;

  @Field()
  @IsString()
  bodyHtml!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @Field(() => MarketingCampaignAudience)
  @IsEnum(MarketingCampaignAudience)
  audience!: MarketingCampaignAudience;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  segmentId?: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  manualCustomerIds?: string[];
}

@InputType()
export class UpdateMarketingEmailCampaignInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  name?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  subject?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  previewText?: string | null;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @Field(() => MarketingCampaignAudience, { nullable: true })
  @IsOptional()
  @IsEnum(MarketingCampaignAudience)
  audience?: MarketingCampaignAudience;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsUUID()
  segmentId?: string | null;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  manualCustomerIds?: string[];
}

@InputType()
export class CreateMarketingEmailTemplateInput {
  @Field()
  @IsString()
  @Length(1, 255)
  name!: string;

  @Field()
  @IsString()
  subjectTemplate!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  previewText?: string;

  @Field()
  @IsString()
  bodyHtml!: string;
}

@InputType()
export class CreateMarketingEmailSegmentInput {
  @Field()
  @IsString()
  @Length(1, 255)
  name!: string;

  @Field(() => MarketingSegmentFilterInput)
  filter!: MarketingSegmentFilterInput;
}

@InputType()
export class UpdateMarketingEmailSegmentInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  name?: string;

  @Field(() => MarketingSegmentFilterInput, { nullable: true })
  @IsOptional()
  filter?: MarketingSegmentFilterInput;
}

@InputType()
export class UpdateMarketingEmailTemplateInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  name?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  subjectTemplate?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  previewText?: string | null;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  bodyHtml?: string;
}

@InputType()
export class UpdateMarketingEmailAutomationInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  delayMinutes?: number;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  subject?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  previewText?: string | null;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  bodyHtml?: string;
}

@InputType()
export class PreviewMarketingAudienceInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @Field(() => MarketingCampaignAudience, { nullable: true })
  @IsOptional()
  @IsEnum(MarketingCampaignAudience)
  audience?: MarketingCampaignAudience;

  @Field({ nullable: true })
  @IsOptional()
  @IsUUID()
  segmentId?: string;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  manualCustomerIds?: string[];

  @Field(() => MarketingSegmentFilterInput, { nullable: true })
  @IsOptional()
  filter?: MarketingSegmentFilterInput;
}
