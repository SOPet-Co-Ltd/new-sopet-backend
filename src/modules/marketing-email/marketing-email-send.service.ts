import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { EmailService } from '../email/email.service';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import {
  MarketingCampaignStatus,
  MarketingDeliverySource,
  MarketingDeliveryStatus,
} from '../../database/entities/enums/marketing-email.enums';
import { MarketingEmailAudienceService } from './marketing-email-audience.service';
import {
  appendMarketingUnsubscribeFooter,
  buildMarketingPlainText,
  mergeMarketingTemplate,
} from './marketing-content.util';
import { signMarketingUnsubscribeToken } from './marketing-unsubscribe.util';

@Injectable()
export class MarketingEmailSendService {
  private readonly logger = new Logger(MarketingEmailSendService.name);
  private readonly storefrontUrl: string;
  private readonly unsubscribeSecret: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly audienceService: MarketingEmailAudienceService,
    @InjectRepository(MarketingEmailCampaign)
    private readonly campaignRepository: Repository<MarketingEmailCampaign>,
    @InjectRepository(MarketingEmailDelivery)
    private readonly deliveryRepository: Repository<MarketingEmailDelivery>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
  ) {
    this.storefrontUrl = (
      this.configService.get<string>('app.storefrontUrl') || 'http://localhost:3000'
    ).replace(/\/$/, '');
    this.unsubscribeSecret = this.configService.get<string>('jwt.secret')!;
  }

  buildUnsubscribeUrl(customerId: string): string {
    const token = signMarketingUnsubscribeToken(customerId, this.unsubscribeSecret);
    return `${this.storefrontUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  async startCampaignSend(campaignId: string): Promise<MarketingEmailCampaign> {
    const campaign = await this.campaignRepository.findOne({ where: { id: campaignId } });
    if (!campaign) {
      throw new BadRequestException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
    }
    if (campaign.status === MarketingCampaignStatus.SENDING) {
      throw new BadRequestException({
        code: 'CAMPAIGN_ALREADY_SENDING',
        message: 'This campaign is already sending',
      });
    }

    const customers = await this.audienceService.listAllAudienceCustomerIds(campaign);
    if (customers.length === 0) {
      throw new BadRequestException({
        code: 'MARKETING_EMAIL_NO_RECIPIENTS',
        message: 'No eligible recipients for this campaign',
      });
    }

    await this.deliveryRepository.delete({ campaignId: campaign.id });

    campaign.status = MarketingCampaignStatus.SENDING;
    campaign.startedAt = new Date();
    campaign.scheduledAt = null;
    await this.campaignRepository.save(campaign);

    const deliveries: MarketingEmailDelivery[] = [];
    for (const customer of customers) {
      const delivery = this.deliveryRepository.create({
        sourceType: MarketingDeliverySource.CAMPAIGN,
        campaignId: campaign.id,
        customerId: customer.id,
        email: customer.email!.trim(),
        status: MarketingDeliveryStatus.QUEUED,
      });
      deliveries.push(await this.deliveryRepository.save(delivery));
    }

    for (const delivery of deliveries) {
      try {
        await this.processDeliveryJob(delivery.id);
      } catch (error) {
        this.logger.error(
          `Marketing delivery crashed id=${delivery.id}: ${
            error instanceof Error ? error.message : 'unknown'
          }`,
        );
        await this.deliveryRepository.update(delivery.id, {
          status: MarketingDeliveryStatus.FAILED,
          failReason: 'send_failed',
        });
        await this.maybeCompleteCampaign(campaign.id);
      }
    }
    await this.maybeCompleteCampaign(campaign.id);

    const updated = await this.campaignRepository.findOne({ where: { id: campaign.id } });
    if (!updated) {
      throw new BadRequestException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found' });
    }
    return updated;
  }

  async processDeliveryJob(deliveryId: string): Promise<void> {
    const delivery = await this.deliveryRepository.findOne({
      where: { id: deliveryId },
      relations: ['campaign'],
    });
    if (!delivery) {
      return;
    }
    if (delivery.status !== MarketingDeliveryStatus.QUEUED) {
      return;
    }

    if (delivery.sourceType === MarketingDeliverySource.AUTOMATION || delivery.automationKey) {
      delivery.status = MarketingDeliveryStatus.SKIPPED;
      delivery.skipReason = 'automation_disabled';
      await this.deliveryRepository.save(delivery);
      return;
    }

    const customer = await this.customerRepository.findOne({ where: { id: delivery.customerId } });
    if (
      !customer ||
      customer.deletedAt ||
      !customer.isActive ||
      !customer.marketingEmailOptIn ||
      !customer.email?.trim()
    ) {
      delivery.status = MarketingDeliveryStatus.SKIPPED;
      delivery.skipReason = 'opt_out_or_ineligible';
      await this.deliveryRepository.save(delivery);
      await this.maybeCompleteCampaign(delivery.campaignId);
      return;
    }

    let subject: string;
    let previewText: string | null = null;
    let bodyHtml: string;

    if (delivery.sourceType === MarketingDeliverySource.CAMPAIGN && delivery.campaignId) {
      const campaign =
        delivery.campaign ??
        (await this.campaignRepository.findOne({ where: { id: delivery.campaignId } }));
      if (!campaign) {
        delivery.status = MarketingDeliveryStatus.FAILED;
        delivery.failReason = 'campaign_missing';
        await this.deliveryRepository.save(delivery);
        await this.maybeCompleteCampaign(delivery.campaignId);
        return;
      }
      subject = campaign.subject;
      previewText = campaign.previewText;
      bodyHtml = campaign.bodyHtml;
    } else {
      delivery.status = MarketingDeliveryStatus.FAILED;
      delivery.failReason = 'missing_content';
      await this.deliveryRepository.save(delivery);
      await this.maybeCompleteCampaign(delivery.campaignId);
      return;
    }

    const customerName = customer.fullName?.trim() || 'ลูกค้า';
    const unsubscribeUrl = this.buildUnsubscribeUrl(customer.id);
    const vars = { customerName, unsubscribeUrl };

    let html = mergeMarketingTemplate(bodyHtml, vars);
    html = appendMarketingUnsubscribeFooter(html, unsubscribeUrl);
    const mergedSubject = mergeMarketingTemplate(subject, vars);
    let htmlWithPreview = html;
    if (previewText?.trim()) {
      const hiddenPreview = mergeMarketingTemplate(previewText, vars);
      htmlWithPreview =
        `<div style="display:none;max-height:0;overflow:hidden;">${hiddenPreview}</div>` + html;
    }

    try {
      const listUnsubscribe = `<${unsubscribeUrl}>`;
      const { id: resendId } = await this.emailService.send({
        to: delivery.email,
        subject: mergedSubject,
        html: htmlWithPreview,
        text: buildMarketingPlainText(html),
        forceSend: true,
        headers: {
          'List-Unsubscribe': listUnsubscribe,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      });
      delivery.status = MarketingDeliveryStatus.SENT;
      delivery.resendEmailId = resendId;
      delivery.sentAt = new Date();
      await this.deliveryRepository.save(delivery);
    } catch (error) {
      delivery.status = MarketingDeliveryStatus.FAILED;
      delivery.failReason = error instanceof Error ? error.message.slice(0, 500) : 'send_failed';
      await this.deliveryRepository.save(delivery);
      this.logger.warn(`Marketing delivery failed id=${delivery.id}`);
    }

    await this.maybeCompleteCampaign(delivery.campaignId);
  }

  async maybeCompleteCampaign(campaignId: string | null): Promise<void> {
    if (!campaignId) {
      return;
    }
    const campaign = await this.campaignRepository.findOne({ where: { id: campaignId } });
    if (!campaign || campaign.status !== MarketingCampaignStatus.SENDING) {
      return;
    }
    const pending = await this.deliveryRepository.count({
      where: { campaignId, status: MarketingDeliveryStatus.QUEUED },
    });
    if (pending > 0) {
      return;
    }
    const failed = await this.deliveryRepository.count({
      where: { campaignId, status: MarketingDeliveryStatus.FAILED },
    });
    const sent = await this.deliveryRepository.count({
      where: {
        campaignId,
        status: In([
          MarketingDeliveryStatus.SENT,
          MarketingDeliveryStatus.DELIVERED,
          MarketingDeliveryStatus.OPENED,
          MarketingDeliveryStatus.CLICKED,
        ]),
      },
    });
    campaign.status =
      sent > 0 || failed === 0 ? MarketingCampaignStatus.SENT : MarketingCampaignStatus.FAILED;
    campaign.completedAt = new Date();
    await this.campaignRepository.save(campaign);
  }

  async optOutCustomer(customerId: string): Promise<void> {
    await this.customerRepository.update(
      { id: customerId },
      {
        marketingEmailOptIn: false,
        marketingEmailUnsubscribedAt: new Date(),
      },
    );
  }
}
