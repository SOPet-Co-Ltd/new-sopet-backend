import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { MarketingEmailAutomation } from '../../database/entities/marketing-email-automation.entity';
import { MarketingAutomationKey } from '../../database/entities/enums/marketing-email.enums';
import {
  MARKETING_AUTOMATION_SCAN_JOB,
  MARKETING_AUTOMATION_SCAN_QUEUE,
} from './marketing-email.constants';
import { validateMarketingEmailContent } from './marketing-content.util';

@Injectable()
export class MarketingEmailAutomationService implements OnModuleInit, OnModuleDestroy {
  constructor(
    @InjectRepository(MarketingEmailAutomation)
    private readonly automationRepository: Repository<MarketingEmailAutomation>,
    @Optional()
    @InjectQueue(MARKETING_AUTOMATION_SCAN_QUEUE)
    private readonly scanQueue?: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.scanQueue) {
      return;
    }
    const existing = await this.scanQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === MARKETING_AUTOMATION_SCAN_JOB) {
        await this.scanQueue.removeRepeatableByKey(job.key);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.scanQueue?.close();
  }

  async listAutomations(): Promise<MarketingEmailAutomation[]> {
    return this.automationRepository.find({ order: { key: 'ASC' } });
  }

  async updateAutomation(
    key: MarketingAutomationKey,
    input: {
      enabled?: boolean;
      delayMinutes?: number;
      subject?: string;
      previewText?: string | null;
      bodyHtml?: string;
    },
  ): Promise<MarketingEmailAutomation> {
    const automation = await this.automationRepository.findOne({ where: { key } });
    if (!automation) {
      throw new Error(`Automation ${key} not found`);
    }
    if (input.enabled !== undefined) automation.enabled = input.enabled;
    if (input.delayMinutes !== undefined) automation.delayMinutes = input.delayMinutes;
    if (input.subject !== undefined) automation.subject = input.subject;
    if (input.previewText !== undefined) automation.previewText = input.previewText;
    if (input.bodyHtml !== undefined) automation.bodyHtml = input.bodyHtml;
    validateMarketingEmailContent({
      subject: automation.subject,
      previewText: automation.previewText,
      bodyHtml: automation.bodyHtml,
    });
    return this.automationRepository.save(automation);
  }
}
