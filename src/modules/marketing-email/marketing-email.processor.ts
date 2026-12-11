import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import {
  MARKETING_AUTOMATION_SCAN_JOB,
  MARKETING_AUTOMATION_SCAN_QUEUE,
} from './marketing-email.constants';

@Processor(MARKETING_AUTOMATION_SCAN_QUEUE, { concurrency: 1 })
export class MarketingAutomationScanProcessor extends WorkerHost {
  process(job: Job): Promise<void> {
    if (job.name !== MARKETING_AUTOMATION_SCAN_JOB) {
      return Promise.resolve();
    }
    return Promise.resolve();
  }
}
