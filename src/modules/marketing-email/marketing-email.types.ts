import { Field, GraphQLISODateTime, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  MarketingAutomationKey,
  MarketingCampaignAudience,
  MarketingCampaignStatus,
  MarketingDeliveryStatus,
} from '../../database/entities/enums/marketing-email.enums';

registerEnumType(MarketingCampaignStatus, { name: 'MarketingCampaignStatus' });
registerEnumType(MarketingCampaignAudience, { name: 'MarketingCampaignAudience' });
registerEnumType(MarketingDeliveryStatus, { name: 'MarketingDeliveryStatus' });
registerEnumType(MarketingAutomationKey, { name: 'MarketingAutomationKey' });

@ObjectType()
export class MarketingEmailTemplateType {
  @Field()
  id!: string;

  @Field()
  name!: string;

  @Field()
  subjectTemplate!: string;

  @Field(() => String, { nullable: true })
  previewText?: string | null;

  @Field()
  bodyHtml!: string;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt!: Date;
}

@ObjectType()
export class MarketingEmailSegmentType {
  @Field()
  id!: string;

  @Field()
  name!: string;

  @Field(() => Int, { nullable: true })
  registeredWithinDays?: number | null;

  @Field(() => Boolean, { nullable: true })
  hasPaidOrder?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  neverOrdered?: boolean | null;

  @Field(() => [String], { nullable: true })
  customerIds?: string[] | null;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt!: Date;
}

@ObjectType()
export class MarketingEmailCampaignType {
  @Field()
  id!: string;

  @Field()
  name!: string;

  @Field()
  subject!: string;

  @Field(() => String, { nullable: true })
  previewText?: string | null;

  @Field()
  bodyHtml!: string;

  @Field(() => MarketingCampaignStatus)
  status!: MarketingCampaignStatus;

  @Field(() => MarketingCampaignAudience)
  audience!: MarketingCampaignAudience;

  @Field(() => String, { nullable: true })
  segmentId?: string | null;

  @Field(() => [String])
  manualCustomerIds!: string[];

  @Field(() => GraphQLISODateTime, { nullable: true })
  scheduledAt?: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  startedAt?: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  completedAt?: Date | null;

  @Field(() => Int, { nullable: true })
  eligibleRecipientCount?: number | null;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => GraphQLISODateTime)
  updatedAt!: Date;
}

@ObjectType()
export class MarketingEmailCampaignConnection {
  @Field(() => [MarketingEmailCampaignType])
  items!: MarketingEmailCampaignType[];

  @Field(() => Int)
  total!: number;
}

@ObjectType()
export class MarketingAudienceMemberType {
  @Field()
  id!: string;

  @Field(() => String, { nullable: true })
  fullName?: string | null;

  @Field(() => String, { nullable: true })
  email?: string | null;

  @Field()
  phone!: string;
}

@ObjectType()
export class MarketingAudiencePreviewType {
  @Field(() => Int)
  total!: number;

  @Field(() => [MarketingAudienceMemberType])
  items!: MarketingAudienceMemberType[];
}

@ObjectType()
export class MarketingCampaignStatsType {
  @Field(() => Int)
  sent!: number;

  @Field(() => Int)
  delivered!: number;

  @Field(() => Int)
  opened!: number;

  @Field(() => Int)
  clicked!: number;

  @Field(() => Int)
  bounced!: number;

  @Field(() => Int)
  failed!: number;

  @Field(() => Int)
  skipped!: number;

  @Field(() => Int)
  unsubscribed!: number;
}

@ObjectType()
export class MarketingEmailRecentCampaignType {
  @Field()
  id!: string;

  @Field()
  name!: string;

  @Field(() => MarketingCampaignStatus)
  status!: MarketingCampaignStatus;

  @Field(() => GraphQLISODateTime, { nullable: true })
  completedAt?: Date | null;

  @Field(() => MarketingCampaignStatsType)
  stats!: MarketingCampaignStatsType;
}

@ObjectType()
export class MarketingEmailOverviewType {
  @Field(() => Int)
  segmentCount!: number;

  @Field(() => Int)
  templateCount!: number;

  @Field(() => Int)
  campaignTotal!: number;

  @Field(() => Int)
  campaignDraftCount!: number;

  @Field(() => Int)
  campaignSentCount!: number;

  @Field(() => Int)
  campaignSendingCount!: number;

  @Field(() => Int)
  campaignFailedCount!: number;

  @Field(() => MarketingCampaignStatsType)
  deliveryTotals!: MarketingCampaignStatsType;

  @Field(() => [MarketingEmailRecentCampaignType])
  recentCampaigns!: MarketingEmailRecentCampaignType[];
}

@ObjectType()
export class MarketingEmailDeliveryType {
  @Field()
  id!: string;

  @Field()
  customerId!: string;

  @Field()
  email!: string;

  @Field(() => MarketingDeliveryStatus)
  status!: MarketingDeliveryStatus;

  @Field(() => String, { nullable: true })
  skipReason?: string | null;

  @Field(() => String, { nullable: true })
  failReason?: string | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  sentAt?: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  openedAt?: Date | null;

  @Field(() => GraphQLISODateTime, { nullable: true })
  clickedAt?: Date | null;
}

@ObjectType()
export class MarketingEmailDeliveryConnection {
  @Field(() => [MarketingEmailDeliveryType])
  items!: MarketingEmailDeliveryType[];

  @Field(() => Int)
  total!: number;
}

@ObjectType()
export class MarketingEmailAutomationType {
  @Field(() => MarketingAutomationKey)
  key!: MarketingAutomationKey;

  @Field()
  enabled!: boolean;

  @Field(() => Int)
  delayMinutes!: number;

  @Field()
  subject!: string;

  @Field(() => String, { nullable: true })
  previewText?: string | null;

  @Field()
  bodyHtml!: string;

  @Field(() => GraphQLISODateTime)
  updatedAt!: Date;
}
