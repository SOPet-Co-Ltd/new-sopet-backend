import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import { verifyResendSvixWebhook } from './resend-webhook-verify.util';
import { MarketingDeliveryStatus } from '../../database/entities/enums/marketing-email.enums';
import { MarketingEmailSendService } from './marketing-email-send.service';

const STATUS_RANK: Record<MarketingDeliveryStatus, number> = {
  [MarketingDeliveryStatus.QUEUED]: 0,
  [MarketingDeliveryStatus.SKIPPED]: 1,
  [MarketingDeliveryStatus.FAILED]: 1,
  [MarketingDeliveryStatus.SENT]: 2,
  [MarketingDeliveryStatus.DELIVERED]: 3,
  [MarketingDeliveryStatus.OPENED]: 4,
  [MarketingDeliveryStatus.CLICKED]: 5,
  [MarketingDeliveryStatus.BOUNCED]: 6,
};

@Injectable()
export class MarketingEmailWebhookService {
  private readonly logger = new Logger(MarketingEmailWebhookService.name);
  private readonly webhookSecret: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly sendService: MarketingEmailSendService,
    @InjectRepository(MarketingEmailDelivery)
    private readonly deliveryRepository: Repository<MarketingEmailDelivery>,
  ) {
    this.webhookSecret = this.configService.get<string>('marketingEmail.resendWebhookSecret') || '';
  }

  verifyAndParse(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): Record<string, unknown> {
    if (!this.webhookSecret) {
      throw new UnauthorizedException('Webhook not configured');
    }
    return verifyResendSvixWebhook(this.webhookSecret, rawBody, {
      id: String(headers['svix-id'] ?? ''),
      timestamp: String(headers['svix-timestamp'] ?? ''),
      signature: String(headers['svix-signature'] ?? ''),
    });
  }

  async handleResendEvent(payload: Record<string, unknown>): Promise<void> {
    const eventType = typeof payload.type === 'string' ? payload.type : '';
    const data = payload.data as Record<string, unknown> | undefined;
    const emailId = typeof data?.email_id === 'string' ? data.email_id : null;
    if (!emailId) {
      return;
    }

    const delivery = await this.deliveryRepository.findOne({
      where: { resendEmailId: emailId },
    });
    if (!delivery) {
      return;
    }

    const now = new Date();
    switch (eventType) {
      case 'email.delivered':
        this.promoteStatus(delivery, MarketingDeliveryStatus.DELIVERED);
        delivery.deliveredAt = delivery.deliveredAt ?? now;
        break;
      case 'email.opened':
        this.promoteStatus(delivery, MarketingDeliveryStatus.OPENED);
        delivery.openedAt = delivery.openedAt ?? now;
        break;
      case 'email.clicked':
        this.promoteStatus(delivery, MarketingDeliveryStatus.CLICKED);
        delivery.clickedAt = delivery.clickedAt ?? now;
        break;
      case 'email.bounced':
        delivery.status = MarketingDeliveryStatus.BOUNCED;
        delivery.bouncedAt = now;
        await this.sendService.optOutCustomer(delivery.customerId);
        break;
      case 'email.complained':
        await this.sendService.optOutCustomer(delivery.customerId);
        break;
      default:
        return;
    }
    await this.deliveryRepository.save(delivery);
  }

  private promoteStatus(delivery: MarketingEmailDelivery, next: MarketingDeliveryStatus): void {
    if (STATUS_RANK[next] >= STATUS_RANK[delivery.status]) {
      delivery.status = next;
    }
  }
}
