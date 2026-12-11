import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { isRedisConfigured } from '../../common/utils/is-redis-configured';
import marketingEmailConfig from '../../config/marketing-email.config';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailTemplate } from '../../database/entities/marketing-email-template.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import { MarketingEmailAutomation } from '../../database/entities/marketing-email-automation.entity';
import { MarketingEmailService } from './marketing-email.service';
import { MarketingEmailAudienceService } from './marketing-email-audience.service';
import { MarketingEmailSendService } from './marketing-email-send.service';
import { MarketingEmailConsentService } from './marketing-email-consent.service';
import { MarketingEmailAutomationService } from './marketing-email-automation.service';
import { MarketingEmailWebhookService } from './marketing-email-webhook.service';
import { MarketingEmailWebhookController } from './marketing-email-webhook.controller';
import { MarketingEmailResolver } from './marketing-email.resolver';
import { MARKETING_AUTOMATION_SCAN_QUEUE } from './marketing-email.constants';
import { MarketingAutomationScanProcessor } from './marketing-email.processor';

const queueImports = isRedisConfigured()
  ? [BullModule.registerQueue({ name: MARKETING_AUTOMATION_SCAN_QUEUE })]
  : [];

const queueProcessors = isRedisConfigured() ? [MarketingAutomationScanProcessor] : [];

@Module({
  imports: [
    ConfigModule.forFeature(marketingEmailConfig),
    TypeOrmModule.forFeature([
      Customer,
      MarketingEmailTemplate,
      MarketingEmailSegment,
      MarketingEmailCampaign,
      MarketingEmailDelivery,
      MarketingEmailAutomation,
    ]),
    ...queueImports,
  ],
  controllers: [MarketingEmailWebhookController],
  providers: [
    MarketingEmailService,
    MarketingEmailAudienceService,
    MarketingEmailSendService,
    MarketingEmailAutomationService,
    MarketingEmailConsentService,
    MarketingEmailWebhookService,
    MarketingEmailResolver,
    ...queueProcessors,
  ],
  exports: [MarketingEmailConsentService],
})
export class MarketingEmailModule {}
