import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailTemplate } from '../../database/entities/marketing-email-template.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import {
  MarketingCampaignAudience,
  MarketingCampaignStatus,
  MarketingDeliveryStatus,
} from '../../database/entities/enums/marketing-email.enums';
import { validateMarketingEmailContent } from './marketing-content.util';
import { MarketingEmailSendService } from './marketing-email-send.service';
import { MarketingSegmentFilterJson } from './marketing-segment-filter.types';

export function rollupDeliveryStatusCounts(counts: Record<string, number>): {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  skipped: number;
} {
  const sentOnly = counts[MarketingDeliveryStatus.SENT] ?? 0;
  const deliveredOnly = counts[MarketingDeliveryStatus.DELIVERED] ?? 0;
  const openedOnly = counts[MarketingDeliveryStatus.OPENED] ?? 0;
  const clicked = counts[MarketingDeliveryStatus.CLICKED] ?? 0;
  return {
    sent: sentOnly + deliveredOnly + openedOnly + clicked,
    delivered: deliveredOnly + openedOnly + clicked,
    opened: openedOnly + clicked,
    clicked,
    bounced: counts[MarketingDeliveryStatus.BOUNCED] ?? 0,
    failed: counts[MarketingDeliveryStatus.FAILED] ?? 0,
    skipped: counts[MarketingDeliveryStatus.SKIPPED] ?? 0,
  };
}

@Injectable()
export class MarketingEmailService {
  constructor(
    @InjectRepository(MarketingEmailCampaign)
    private readonly campaignRepository: Repository<MarketingEmailCampaign>,
    @InjectRepository(MarketingEmailTemplate)
    private readonly templateRepository: Repository<MarketingEmailTemplate>,
    @InjectRepository(MarketingEmailSegment)
    private readonly segmentRepository: Repository<MarketingEmailSegment>,
    @InjectRepository(MarketingEmailDelivery)
    private readonly deliveryRepository: Repository<MarketingEmailDelivery>,
    private readonly sendService: MarketingEmailSendService,
  ) {}

  async listCampaigns(
    page: number,
    limit: number,
  ): Promise<{ items: MarketingEmailCampaign[]; total: number }> {
    const [items, total] = await this.campaignRepository.findAndCount({
      order: { updatedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  async getCampaign(id: string): Promise<MarketingEmailCampaign> {
    const campaign = await this.campaignRepository.findOne({ where: { id } });
    if (!campaign) {
      throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
    }
    return campaign;
  }

  async createCampaign(
    input: {
      name: string;
      subject: string;
      previewText?: string | null;
      bodyHtml: string;
      templateId?: string | null;
      audience: MarketingCampaignAudience;
      segmentId?: string | null;
      manualCustomerIds?: string[];
    },
    adminUserId: string,
  ): Promise<MarketingEmailCampaign> {
    validateMarketingEmailContent({
      subject: input.subject,
      previewText: input.previewText,
      bodyHtml: input.bodyHtml,
    });
    await this.validateAudienceRefs({
      audience: input.audience,
      segmentId: input.segmentId ?? null,
      manualCustomerIds: input.manualCustomerIds ?? [],
    });
    const campaign = this.campaignRepository.create({
      name: input.name.trim(),
      subject: input.subject,
      previewText: input.previewText ?? null,
      bodyHtml: input.bodyHtml,
      templateId: input.templateId ?? null,
      audience: input.audience,
      segmentId: input.segmentId ?? null,
      manualCustomerIds: input.manualCustomerIds ?? [],
      status: MarketingCampaignStatus.DRAFT,
      createdByUserId: adminUserId,
    });
    return this.campaignRepository.save(campaign);
  }

  async updateCampaign(
    id: string,
    input: {
      name?: string;
      subject?: string;
      previewText?: string | null;
      bodyHtml?: string;
      audience?: MarketingCampaignAudience;
      segmentId?: string | null;
      manualCustomerIds?: string[];
    },
  ): Promise<MarketingEmailCampaign> {
    const campaign = await this.getCampaign(id);
    if (campaign.status === MarketingCampaignStatus.SENDING) {
      throw new BadRequestException({
        code: 'CAMPAIGN_LOCKED',
        message: 'A campaign that is currently sending cannot be edited',
      });
    }
    if (input.name !== undefined) campaign.name = input.name.trim();
    if (input.subject !== undefined) campaign.subject = input.subject;
    if (input.previewText !== undefined) campaign.previewText = input.previewText;
    if (input.bodyHtml !== undefined) campaign.bodyHtml = input.bodyHtml;
    if (input.audience !== undefined) campaign.audience = input.audience;
    if (input.segmentId !== undefined) campaign.segmentId = input.segmentId;
    if (input.manualCustomerIds !== undefined) campaign.manualCustomerIds = input.manualCustomerIds;
    validateMarketingEmailContent({
      subject: campaign.subject,
      previewText: campaign.previewText,
      bodyHtml: campaign.bodyHtml,
    });
    await this.validateAudienceRefs(campaign);
    return this.campaignRepository.save(campaign);
  }

  private async validateAudienceRefs(
    input: Pick<MarketingEmailCampaign, 'audience' | 'segmentId' | 'manualCustomerIds'>,
  ): Promise<void> {
    if (input.audience === MarketingCampaignAudience.SEGMENT) {
      if (!input.segmentId) {
        throw new BadRequestException({
          code: 'SEGMENT_REQUIRED',
          message: 'Segment is required for segment audience',
        });
      }
      const segment = await this.segmentRepository.findOne({ where: { id: input.segmentId } });
      if (!segment) {
        throw new NotFoundException({ code: 'SEGMENT_NOT_FOUND', message: 'Segment not found' });
      }
    }
  }

  async deleteCampaign(id: string): Promise<boolean> {
    const campaign = await this.getCampaign(id);
    if (campaign.status === MarketingCampaignStatus.SENDING) {
      throw new BadRequestException({
        code: 'CAMPAIGN_NOT_DELETABLE',
        message: 'A campaign that is currently sending cannot be deleted',
      });
    }
    await this.campaignRepository.delete(id);
    return true;
  }

  async sendCampaignNow(id: string): Promise<MarketingEmailCampaign> {
    return this.sendService.startCampaignSend(id);
  }

  async duplicateTemplateToCampaign(
    templateId: string,
    adminUserId: string,
  ): Promise<MarketingEmailCampaign> {
    const template = await this.templateRepository.findOne({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' });
    }
    return this.createCampaign(
      {
        name: `${template.name} (สำเนา)`,
        subject: template.subjectTemplate,
        previewText: template.previewText,
        bodyHtml: template.bodyHtml,
        templateId: template.id,
        audience: MarketingCampaignAudience.ALL_SUBSCRIBERS,
      },
      adminUserId,
    );
  }

  async listTemplates(): Promise<MarketingEmailTemplate[]> {
    return this.templateRepository.find({ order: { name: 'ASC' } });
  }

  async createTemplate(input: {
    name: string;
    subjectTemplate: string;
    previewText?: string | null;
    bodyHtml: string;
  }): Promise<MarketingEmailTemplate> {
    validateMarketingEmailContent({
      subject: input.subjectTemplate,
      previewText: input.previewText,
      bodyHtml: input.bodyHtml,
    });
    const row = this.templateRepository.create({
      name: input.name.trim(),
      subjectTemplate: input.subjectTemplate,
      previewText: input.previewText ?? null,
      bodyHtml: input.bodyHtml,
    });
    return this.templateRepository.save(row);
  }

  async listSegments(): Promise<MarketingEmailSegment[]> {
    return this.segmentRepository.find({ order: { name: 'ASC' } });
  }

  async getSegment(id: string): Promise<MarketingEmailSegment> {
    const segment = await this.segmentRepository.findOne({ where: { id } });
    if (!segment) {
      throw new NotFoundException({ code: 'SEGMENT_NOT_FOUND', message: 'Segment not found' });
    }
    return segment;
  }

  async createSegment(
    name: string,
    filter: MarketingSegmentFilterJson,
  ): Promise<MarketingEmailSegment> {
    const row = this.segmentRepository.create({ name: name.trim(), filter });
    return this.segmentRepository.save(row);
  }

  async updateSegment(
    id: string,
    input: { name?: string; filter?: MarketingSegmentFilterJson },
  ): Promise<MarketingEmailSegment> {
    const segment = await this.segmentRepository.findOne({ where: { id } });
    if (!segment) {
      throw new NotFoundException({ code: 'SEGMENT_NOT_FOUND', message: 'Segment not found' });
    }
    if (input.name !== undefined) segment.name = input.name.trim();
    if (input.filter !== undefined) segment.filter = input.filter;
    return this.segmentRepository.save(segment);
  }

  async deleteSegment(id: string): Promise<boolean> {
    const segment = await this.segmentRepository.findOne({ where: { id } });
    if (!segment) {
      throw new NotFoundException({ code: 'SEGMENT_NOT_FOUND', message: 'Segment not found' });
    }
    const campaignRefs = await this.campaignRepository.count({
      where: { segmentId: id },
    });
    if (campaignRefs > 0) {
      throw new BadRequestException({
        code: 'SEGMENT_IN_USE',
        message: 'Segment is referenced by one or more campaigns',
      });
    }
    await this.segmentRepository.delete(id);
    return true;
  }

  async getTemplate(id: string): Promise<MarketingEmailTemplate> {
    const template = await this.templateRepository.findOne({ where: { id } });
    if (!template) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' });
    }
    return template;
  }

  async updateTemplate(
    id: string,
    input: {
      name?: string;
      subjectTemplate?: string;
      previewText?: string | null;
      bodyHtml?: string;
    },
  ): Promise<MarketingEmailTemplate> {
    const template = await this.getTemplate(id);
    if (input.name !== undefined) template.name = input.name.trim();
    if (input.subjectTemplate !== undefined) template.subjectTemplate = input.subjectTemplate;
    if (input.previewText !== undefined) template.previewText = input.previewText;
    if (input.bodyHtml !== undefined) template.bodyHtml = input.bodyHtml;
    validateMarketingEmailContent({
      subject: template.subjectTemplate,
      previewText: template.previewText,
      bodyHtml: template.bodyHtml,
    });
    return this.templateRepository.save(template);
  }

  async deleteTemplate(id: string): Promise<boolean> {
    await this.getTemplate(id);
    await this.templateRepository.delete(id);
    return true;
  }

  async getCampaignStats(campaignId: string): Promise<{
    sent: number;
    delivered: number;
    opened: number;
    clicked: number;
    bounced: number;
    failed: number;
    skipped: number;
    unsubscribed: number;
  }> {
    return this.aggregateDeliveryStats(campaignId);
  }

  async listCampaignDeliveries(
    campaignId: string,
    page: number,
    limit: number,
  ): Promise<{ items: MarketingEmailDelivery[]; total: number }> {
    const [items, total] = await this.deliveryRepository.findAndCount({
      where: { campaignId },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  private async aggregateDeliveryStats(campaignId?: string): Promise<{
    sent: number;
    delivered: number;
    opened: number;
    clicked: number;
    bounced: number;
    failed: number;
    skipped: number;
    unsubscribed: number;
  }> {
    const qb = this.deliveryRepository
      .createQueryBuilder('d')
      .select('d.status', 'status')
      .addSelect('COUNT(*)', 'count');
    if (campaignId) {
      qb.where('d.campaign_id = :campaignId', { campaignId });
    }
    const rows = await qb.groupBy('d.status').getRawMany<{
      status: MarketingDeliveryStatus;
      count: string;
    }>();
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.status] = parseInt(row.count, 10);
    }
    return {
      ...rollupDeliveryStatusCounts(counts),
      unsubscribed: await this.countUnsubscribedRecipients(campaignId),
    };
  }

  private async countUnsubscribedRecipients(campaignId?: string): Promise<number> {
    const qb = this.deliveryRepository
      .createQueryBuilder('d')
      .innerJoin('customers', 'c', 'c.id = d.customer_id')
      .where('c.marketing_email_unsubscribed_at IS NOT NULL');
    if (campaignId) {
      qb.andWhere('d.campaign_id = :campaignId', { campaignId });
    }
    const row = await qb
      .select('COUNT(DISTINCT d.customer_id)', 'cnt')
      .getRawOne<{ cnt: string }>();
    return Number(row?.cnt ?? 0);
  }

  async getOverview(): Promise<{
    segmentCount: number;
    templateCount: number;
    campaignTotal: number;
    campaignDraftCount: number;
    campaignSentCount: number;
    campaignSendingCount: number;
    campaignFailedCount: number;
    deliveryTotals: Awaited<ReturnType<MarketingEmailService['aggregateDeliveryStats']>>;
    recentCampaigns: Array<{
      id: string;
      name: string;
      status: MarketingCampaignStatus;
      completedAt: Date | null;
      stats: Awaited<ReturnType<MarketingEmailService['aggregateDeliveryStats']>>;
    }>;
  }> {
    const [segmentCount, templateCount, campaignTotal] = await Promise.all([
      this.segmentRepository.count(),
      this.templateRepository.count(),
      this.campaignRepository.count(),
    ]);

    const statusRows = await this.campaignRepository
      .createQueryBuilder('c')
      .select('c.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('c.status')
      .getRawMany<{ status: MarketingCampaignStatus; count: string }>();

    const byStatus: Record<string, number> = {};
    for (const row of statusRows) {
      byStatus[row.status] = parseInt(row.count, 10);
    }

    const recent = await this.campaignRepository.find({
      where: {
        status: In([
          MarketingCampaignStatus.SENT,
          MarketingCampaignStatus.SENDING,
          MarketingCampaignStatus.FAILED,
        ]),
      },
      order: { completedAt: 'DESC', updatedAt: 'DESC' },
      take: 5,
    });

    const recentCampaigns = await Promise.all(
      recent.map(async (campaign) => ({
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        completedAt: campaign.completedAt,
        stats: await this.getCampaignStats(campaign.id),
      })),
    );

    const deliveryTotals = await this.aggregateDeliveryStats();

    return {
      segmentCount,
      templateCount,
      campaignTotal,
      campaignDraftCount: byStatus[MarketingCampaignStatus.DRAFT] ?? 0,
      campaignSentCount: byStatus[MarketingCampaignStatus.SENT] ?? 0,
      campaignSendingCount: byStatus[MarketingCampaignStatus.SENDING] ?? 0,
      campaignFailedCount: byStatus[MarketingCampaignStatus.FAILED] ?? 0,
      deliveryTotals,
      recentCampaigns,
    };
  }
}
