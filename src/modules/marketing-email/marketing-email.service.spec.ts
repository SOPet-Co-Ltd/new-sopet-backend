import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingEmailTemplate } from '../../database/entities/marketing-email-template.entity';
import {
  MarketingCampaignAudience,
  MarketingCampaignStatus,
  MarketingDeliveryStatus,
} from '../../database/entities/enums/marketing-email.enums';
import { MarketingEmailSendService } from './marketing-email-send.service';
import { MarketingEmailService, rollupDeliveryStatusCounts } from './marketing-email.service';

function buildService(campaign: Partial<MarketingEmailCampaign> | null) {
  const campaignRepository = {
    findOne: jest.fn(() => Promise.resolve(campaign)),
    delete: jest.fn(() => Promise.resolve({ affected: campaign ? 1 : 0 })),
  };
  const service = new MarketingEmailService(
    campaignRepository as unknown as Repository<MarketingEmailCampaign>,
    {} as Repository<MarketingEmailTemplate>,
    {} as Repository<MarketingEmailSegment>,
    {} as Repository<MarketingEmailDelivery>,
    {} as MarketingEmailSendService,
  );
  return { service, campaignRepository };
}

describe('MarketingEmailService.deleteCampaign', () => {
  it('deletes a draft campaign', async () => {
    const { service, campaignRepository } = buildService({
      id: 'camp-1',
      status: MarketingCampaignStatus.DRAFT,
    });

    await expect(service.deleteCampaign('camp-1')).resolves.toBe(true);
    expect(campaignRepository.delete).toHaveBeenCalledWith('camp-1');
  });

  it('deletes a sent campaign', async () => {
    const { service, campaignRepository } = buildService({
      id: 'camp-sent',
      status: MarketingCampaignStatus.SENT,
    });

    await expect(service.deleteCampaign('camp-sent')).resolves.toBe(true);
    expect(campaignRepository.delete).toHaveBeenCalledWith('camp-sent');
  });

  it('rejects delete while a campaign is sending', async () => {
    const { service, campaignRepository } = buildService({
      id: 'camp-sending',
      status: MarketingCampaignStatus.SENDING,
    });

    await expect(service.deleteCampaign('camp-sending')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(campaignRepository.delete).not.toHaveBeenCalled();
  });
});

describe('MarketingEmailService.updateCampaign', () => {
  it('updates a sent campaign so it can be edited and sent again', async () => {
    const campaign = {
      id: 'camp-sent',
      status: MarketingCampaignStatus.SENT,
      name: 'June promo',
      subject: 'Old subject',
      previewText: null,
      bodyHtml: '<p>Hello</p>',
      audience: MarketingCampaignAudience.ALL_SUBSCRIBERS,
      segmentId: null,
      manualCustomerIds: [],
    } as MarketingEmailCampaign;
    const campaignRepository = {
      findOne: jest.fn(() => Promise.resolve(campaign)),
      save: jest.fn((row: MarketingEmailCampaign) => Promise.resolve(row)),
    };
    const service = new MarketingEmailService(
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      {} as Repository<MarketingEmailTemplate>,
      {} as Repository<MarketingEmailSegment>,
      {} as Repository<MarketingEmailDelivery>,
      {} as MarketingEmailSendService,
    );

    const updated = await service.updateCampaign('camp-sent', { subject: 'New subject' });

    expect(updated.subject).toBe('New subject');
    expect(updated.status).toBe(MarketingCampaignStatus.SENT);
    expect(campaignRepository.save).toHaveBeenCalledWith(campaign);
  });

  it('rejects edits while a campaign is sending', async () => {
    const { service, campaignRepository } = buildService({
      id: 'camp-sending',
      status: MarketingCampaignStatus.SENDING,
      subject: 'Hello',
      previewText: null,
      bodyHtml: '<p>Hello</p>',
      audience: MarketingCampaignAudience.ALL_SUBSCRIBERS,
      segmentId: null,
      manualCustomerIds: [],
    });

    await expect(
      service.updateCampaign('camp-sending', { subject: 'Changed' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(campaignRepository.delete).not.toHaveBeenCalled();
  });
});

describe('rollupDeliveryStatusCounts', () => {
  it('counts later funnel events as delivered and opened', () => {
    expect(
      rollupDeliveryStatusCounts({
        [MarketingDeliveryStatus.SENT]: 1,
        [MarketingDeliveryStatus.DELIVERED]: 2,
        [MarketingDeliveryStatus.OPENED]: 3,
        [MarketingDeliveryStatus.CLICKED]: 4,
        [MarketingDeliveryStatus.BOUNCED]: 5,
        [MarketingDeliveryStatus.FAILED]: 6,
        [MarketingDeliveryStatus.SKIPPED]: 7,
      }),
    ).toEqual({
      sent: 10,
      delivered: 9,
      opened: 7,
      clicked: 4,
      bounced: 5,
      failed: 6,
      skipped: 7,
    });
  });
});

describe('MarketingEmailService.getOverview', () => {
  it('returns counts and empty recent campaigns', async () => {
    const segmentRepository = { count: jest.fn(() => Promise.resolve(2)) };
    const templateRepository = { count: jest.fn(() => Promise.resolve(3)) };
    const campaignRepository = {
      count: jest.fn(() => Promise.resolve(5)),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(() =>
          Promise.resolve([
            { status: MarketingCampaignStatus.DRAFT, count: '2' },
            { status: MarketingCampaignStatus.SENT, count: '3' },
          ]),
        ),
      })),
      find: jest.fn(() => Promise.resolve([])),
    };
    const deliveryRepository = {
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(() => Promise.resolve([])),
        getRawOne: jest.fn(() => Promise.resolve({ cnt: '4' })),
      })),
    };
    const service = new MarketingEmailService(
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      templateRepository as unknown as Repository<MarketingEmailTemplate>,
      segmentRepository as unknown as Repository<MarketingEmailSegment>,
      deliveryRepository as unknown as Repository<MarketingEmailDelivery>,
      {} as MarketingEmailSendService,
    );

    const overview = await service.getOverview();

    expect(overview.segmentCount).toBe(2);
    expect(overview.templateCount).toBe(3);
    expect(overview.campaignTotal).toBe(5);
    expect(overview.campaignDraftCount).toBe(2);
    expect(overview.campaignSentCount).toBe(3);
    expect(overview.recentCampaigns).toEqual([]);
    expect(overview.deliveryTotals.unsubscribed).toBe(4);
  });
});

describe('MarketingEmailService.deleteSegment', () => {
  it('deletes a segment with no campaign references', async () => {
    const segmentRepository = {
      findOne: jest.fn(() => Promise.resolve({ id: 'seg-1', name: 'VIP' })),
      delete: jest.fn(() => Promise.resolve({ affected: 1 })),
    };
    const campaignRepository = { count: jest.fn(() => Promise.resolve(0)) };
    const service = new MarketingEmailService(
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      {} as Repository<MarketingEmailTemplate>,
      segmentRepository as unknown as Repository<MarketingEmailSegment>,
      {} as Repository<MarketingEmailDelivery>,
      {} as MarketingEmailSendService,
    );

    await expect(service.deleteSegment('seg-1')).resolves.toBe(true);
    expect(segmentRepository.delete).toHaveBeenCalledWith('seg-1');
  });

  it('rejects delete when campaigns reference the segment', async () => {
    const segmentRepository = {
      findOne: jest.fn(() => Promise.resolve({ id: 'seg-1', name: 'VIP' })),
      delete: jest.fn(),
    };
    const campaignRepository = { count: jest.fn(() => Promise.resolve(2)) };
    const service = new MarketingEmailService(
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      {} as Repository<MarketingEmailTemplate>,
      segmentRepository as unknown as Repository<MarketingEmailSegment>,
      {} as Repository<MarketingEmailDelivery>,
      {} as MarketingEmailSendService,
    );

    await expect(service.deleteSegment('seg-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(segmentRepository.delete).not.toHaveBeenCalled();
  });
});
