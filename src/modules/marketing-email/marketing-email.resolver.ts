import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { Public, CurrentUser, Roles, RequireAdminPermission } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MarketingEmailService } from './marketing-email.service';
import { MarketingEmailAudienceService } from './marketing-email-audience.service';
import { MarketingEmailConsentService } from './marketing-email-consent.service';
import { MarketingEmailAutomationService } from './marketing-email-automation.service';
import {
  CreateMarketingEmailCampaignInput,
  CreateMarketingEmailSegmentInput,
  CreateMarketingEmailTemplateInput,
  UpdateMarketingEmailSegmentInput,
  UpdateMarketingEmailTemplateInput,
  PreviewMarketingAudienceInput,
  UpdateMarketingEmailAutomationInput,
  UpdateMarketingEmailCampaignInput,
} from './marketing-email.inputs';
import {
  MarketingAudiencePreviewType,
  MarketingCampaignStatsType,
  MarketingEmailAutomationType,
  MarketingEmailCampaignConnection,
  MarketingEmailCampaignType,
  MarketingEmailDeliveryConnection,
  MarketingEmailDeliveryType,
  MarketingEmailOverviewType,
  MarketingEmailSegmentType,
  MarketingEmailTemplateType,
} from './marketing-email.types';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingEmailTemplate } from '../../database/entities/marketing-email-template.entity';
import {
  MarketingAutomationKey,
  MarketingCampaignAudience,
  MarketingCampaignStatus,
} from '../../database/entities/enums/marketing-email.enums';
import { MarketingSegmentFilterJson } from './marketing-segment-filter.types';

function mapTemplate(template: MarketingEmailTemplate): MarketingEmailTemplateType {
  return {
    id: template.id,
    name: template.name,
    subjectTemplate: template.subjectTemplate,
    previewText: template.previewText,
    bodyHtml: template.bodyHtml,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

function mapSegment(segment: MarketingEmailSegment): MarketingEmailSegmentType {
  const f = segment.filter ?? {};
  return {
    id: segment.id,
    name: segment.name,
    registeredWithinDays: f.registeredWithinDays ?? null,
    hasPaidOrder: f.hasPaidOrder ?? null,
    neverOrdered: f.neverOrdered ?? null,
    customerIds: f.customerIds?.length ? f.customerIds : null,
    createdAt: segment.createdAt,
    updatedAt: segment.updatedAt,
  };
}

async function mapCampaign(
  campaign: MarketingEmailCampaign,
  audienceService: MarketingEmailAudienceService,
  includeCount: boolean,
): Promise<MarketingEmailCampaignType> {
  const eligibleRecipientCount =
    includeCount && campaign.status === MarketingCampaignStatus.DRAFT
      ? await audienceService.countAudience(campaign)
      : null;
  return {
    id: campaign.id,
    name: campaign.name,
    subject: campaign.subject,
    previewText: campaign.previewText,
    bodyHtml: campaign.bodyHtml,
    status: campaign.status,
    audience: campaign.audience,
    segmentId: campaign.segmentId,
    manualCustomerIds: campaign.manualCustomerIds ?? [],
    scheduledAt: campaign.scheduledAt,
    startedAt: campaign.startedAt,
    completedAt: campaign.completedAt,
    eligibleRecipientCount,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
  };
}

@Resolver()
export class MarketingEmailResolver {
  constructor(
    private readonly marketingService: MarketingEmailService,
    private readonly audienceService: MarketingEmailAudienceService,
    private readonly consentService: MarketingEmailConsentService,
    private readonly automationService: MarketingEmailAutomationService,
  ) {}

  @Mutation(() => Boolean)
  @Public()
  async unsubscribeMarketingEmail(@Args('token') token: string): Promise<boolean> {
    return this.consentService.unsubscribeByToken(token);
  }

  @Query(() => MarketingEmailOverviewType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailOverview(): Promise<MarketingEmailOverviewType> {
    return this.marketingService.getOverview();
  }

  @Query(() => MarketingEmailCampaignConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailCampaigns(
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
  ): Promise<MarketingEmailCampaignConnection> {
    const { items, total } = await this.marketingService.listCampaigns(page, limit);
    const mapped = await Promise.all(items.map((c) => mapCampaign(c, this.audienceService, false)));
    return { items: mapped, total };
  }

  @Query(() => MarketingEmailCampaignType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailCampaign(@Args('id') id: string): Promise<MarketingEmailCampaignType> {
    const campaign = await this.marketingService.getCampaign(id);
    return mapCampaign(campaign, this.audienceService, true);
  }

  @Mutation(() => MarketingEmailCampaignType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async createMarketingEmailCampaign(
    @CurrentUser('id') adminUserId: string,
    @Args('input') input: CreateMarketingEmailCampaignInput,
  ): Promise<MarketingEmailCampaignType> {
    const campaign = await this.marketingService.createCampaign(input, adminUserId);
    return mapCampaign(campaign, this.audienceService, true);
  }

  @Mutation(() => MarketingEmailCampaignType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async updateMarketingEmailCampaign(
    @Args('id') id: string,
    @Args('input') input: UpdateMarketingEmailCampaignInput,
  ): Promise<MarketingEmailCampaignType> {
    const campaign = await this.marketingService.updateCampaign(id, input);
    return mapCampaign(campaign, this.audienceService, true);
  }

  @Mutation(() => MarketingEmailCampaignType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async sendMarketingEmailCampaign(@Args('id') id: string): Promise<MarketingEmailCampaignType> {
    const campaign = await this.marketingService.sendCampaignNow(id);
    return mapCampaign(campaign, this.audienceService, false);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async deleteMarketingEmailCampaign(@Args('id') id: string): Promise<boolean> {
    return this.marketingService.deleteCampaign(id);
  }

  @Query(() => MarketingAudiencePreviewType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async previewMarketingEmailAudience(
    @Args('input') input: PreviewMarketingAudienceInput,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
  ): Promise<MarketingAudiencePreviewType> {
    if (input.campaignId) {
      const campaign = await this.marketingService.getCampaign(input.campaignId);
      const { items, total } = await this.audienceService.listAudience(campaign, page, limit);
      return {
        total,
        items: items.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          email: c.email,
          phone: c.phone,
        })),
      };
    }
    let filter: MarketingSegmentFilterJson = input.filter ?? {};
    if (input.audience === MarketingCampaignAudience.MANUAL) {
      filter = { customerIds: input.manualCustomerIds ?? [] };
    } else if (input.audience === MarketingCampaignAudience.SEGMENT && input.segmentId) {
      const segments = await this.marketingService.listSegments();
      const found = segments.find((s) => s.id === input.segmentId);
      filter = found?.filter ?? {};
    }
    const { items, total } = await this.audienceService.previewSegment(filter, page, limit);
    return {
      total,
      items: items.map((c) => ({
        id: c.id,
        fullName: c.fullName,
        email: c.email,
        phone: c.phone,
      })),
    };
  }

  @Query(() => [MarketingEmailTemplateType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailTemplates(): Promise<MarketingEmailTemplateType[]> {
    const items = await this.marketingService.listTemplates();
    return items.map(mapTemplate);
  }

  @Mutation(() => MarketingEmailTemplateType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async createMarketingEmailTemplate(
    @Args('input') input: CreateMarketingEmailTemplateInput,
  ): Promise<MarketingEmailTemplateType> {
    const t = await this.marketingService.createTemplate(input);
    return mapTemplate(t);
  }

  @Mutation(() => MarketingEmailTemplateType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async updateMarketingEmailTemplate(
    @Args('id') id: string,
    @Args('input') input: UpdateMarketingEmailTemplateInput,
  ): Promise<MarketingEmailTemplateType> {
    const t = await this.marketingService.updateTemplate(id, input);
    return mapTemplate(t);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async deleteMarketingEmailTemplate(@Args('id') id: string): Promise<boolean> {
    return this.marketingService.deleteTemplate(id);
  }

  @Mutation(() => MarketingEmailCampaignType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async createMarketingCampaignFromTemplate(
    @CurrentUser('id') adminUserId: string,
    @Args('templateId') templateId: string,
  ): Promise<MarketingEmailCampaignType> {
    const campaign = await this.marketingService.duplicateTemplateToCampaign(
      templateId,
      adminUserId,
    );
    return mapCampaign(campaign, this.audienceService, true);
  }

  @Query(() => [MarketingEmailSegmentType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailSegments(): Promise<MarketingEmailSegmentType[]> {
    const items = await this.marketingService.listSegments();
    return items.map(mapSegment);
  }

  @Query(() => MarketingEmailSegmentType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailSegment(@Args('id') id: string): Promise<MarketingEmailSegmentType> {
    const segment = await this.marketingService.getSegment(id);
    return mapSegment(segment);
  }

  @Query(() => MarketingEmailTemplateType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailTemplate(@Args('id') id: string): Promise<MarketingEmailTemplateType> {
    const template = await this.marketingService.getTemplate(id);
    return mapTemplate(template);
  }

  @Mutation(() => MarketingEmailSegmentType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async createMarketingEmailSegment(
    @Args('input') input: CreateMarketingEmailSegmentInput,
  ): Promise<MarketingEmailSegmentType> {
    const segment = await this.marketingService.createSegment(input.name, input.filter);
    return mapSegment(segment);
  }

  @Mutation(() => MarketingEmailSegmentType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async updateMarketingEmailSegment(
    @Args('id') id: string,
    @Args('input') input: UpdateMarketingEmailSegmentInput,
  ): Promise<MarketingEmailSegmentType> {
    const segment = await this.marketingService.updateSegment(id, input);
    return mapSegment(segment);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async deleteMarketingEmailSegment(@Args('id') id: string): Promise<boolean> {
    return this.marketingService.deleteSegment(id);
  }

  @Query(() => MarketingCampaignStatsType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailCampaignStats(
    @Args('campaignId') campaignId: string,
  ): Promise<MarketingCampaignStatsType> {
    return this.marketingService.getCampaignStats(campaignId);
  }

  @Query(() => MarketingEmailDeliveryConnection)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailCampaignDeliveries(
    @Args('campaignId') campaignId: string,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
  ): Promise<MarketingEmailDeliveryConnection> {
    const { items, total } = await this.marketingService.listCampaignDeliveries(
      campaignId,
      page,
      limit,
    );
    return {
      total,
      items: items.map((d): MarketingEmailDeliveryType => ({
        id: d.id,
        customerId: d.customerId,
        email: d.email,
        status: d.status,
        skipReason: d.skipReason,
        failReason: d.failReason,
        sentAt: d.sentAt,
        openedAt: d.openedAt,
        clickedAt: d.clickedAt,
      })),
    };
  }

  @Query(() => [MarketingEmailAutomationType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.read')
  async marketingEmailAutomations(): Promise<MarketingEmailAutomationType[]> {
    const items = await this.automationService.listAutomations();
    return items.map((a) => ({
      key: a.key,
      enabled: a.enabled,
      delayMinutes: a.delayMinutes,
      subject: a.subject,
      previewText: a.previewText,
      bodyHtml: a.bodyHtml,
      updatedAt: a.updatedAt,
    }));
  }

  @Mutation(() => MarketingEmailAutomationType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.marketing_email.write')
  async updateMarketingEmailAutomation(
    @Args('key', { type: () => MarketingAutomationKey }) key: MarketingAutomationKey,
    @Args('input') input: UpdateMarketingEmailAutomationInput,
  ): Promise<MarketingEmailAutomationType> {
    const a = await this.automationService.updateAutomation(key, input);
    return {
      key: a.key,
      enabled: a.enabled,
      delayMinutes: a.delayMinutes,
      subject: a.subject,
      previewText: a.previewText,
      bodyHtml: a.bodyHtml,
      updatedAt: a.updatedAt,
    };
  }
}
