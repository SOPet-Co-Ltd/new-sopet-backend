import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../email/email.service';
import { MarketingEmailAudienceService } from './marketing-email-audience.service';
import { MarketingEmailSendService } from './marketing-email-send.service';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailDelivery } from '../../database/entities/marketing-email-delivery.entity';
import { Customer } from '../../database/entities/customer.entity';
import {
  MarketingCampaignStatus,
  MarketingDeliverySource,
  MarketingDeliveryStatus,
} from '../../database/entities/enums/marketing-email.enums';
import { Repository } from 'typeorm';

describe('MarketingEmailSendService', () => {
  it('skips automatic marketing emails instead of sending them', async () => {
    const delivery = {
      id: 'd1',
      status: MarketingDeliveryStatus.QUEUED,
      sourceType: MarketingDeliverySource.AUTOMATION,
      automationKey: 'welcome',
      customerId: 'c1',
      campaignId: null,
    } as MarketingEmailDelivery;
    const deliveryRepository = {
      findOne: jest.fn(() => Promise.resolve(delivery)),
      save: jest.fn((row: MarketingEmailDelivery) => Promise.resolve(row)),
    };
    const emailService = { send: jest.fn() };
    const customer = {
      id: 'c1',
      email: 'a@example.com',
      isActive: true,
      marketingEmailOptIn: true,
      deletedAt: null,
      fullName: 'Ada',
    } as Customer;

    const service = new MarketingEmailSendService(
      {
        get: (key: string) => (key === 'jwt.secret' ? 'secret' : 'http://localhost:3000'),
      } as ConfigService,
      emailService as unknown as EmailService,
      {} as MarketingEmailAudienceService,
      {} as Repository<MarketingEmailCampaign>,
      deliveryRepository as unknown as Repository<MarketingEmailDelivery>,
      { findOne: jest.fn(() => Promise.resolve(customer)) } as unknown as Repository<Customer>,
    );

    await service.processDeliveryJob('d1');

    expect(delivery.status).toBe(MarketingDeliveryStatus.SKIPPED);
    expect(delivery.skipReason).toBe('automation_disabled');
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it('sends a previously sent campaign immediately and replaces earlier deliveries', async () => {
    const campaign = {
      id: 'camp-1',
      status: MarketingCampaignStatus.SENT,
      subject: 'Hello {{customerName}}',
      previewText: null,
      bodyHtml: '<p>Hi {{customerName}}</p>',
      scheduledAt: new Date('2026-01-01T00:00:00.000Z'),
    } as MarketingEmailCampaign;
    const customer = {
      id: 'c1',
      email: 'a@example.com',
      isActive: true,
      marketingEmailOptIn: true,
      deletedAt: null,
      fullName: 'Ada',
    } as Customer;
    const savedDelivery = {
      id: 'd1',
      status: MarketingDeliveryStatus.QUEUED,
      sourceType: MarketingDeliverySource.CAMPAIGN,
      campaignId: 'camp-1',
      customerId: 'c1',
      email: 'a@example.com',
      campaign,
    } as MarketingEmailDelivery;
    const deliveryRepository = {
      delete: jest.fn(() => Promise.resolve({ affected: 1 })),
      create: jest.fn((row: Partial<MarketingEmailDelivery>) => row),
      save: jest.fn((row: MarketingEmailDelivery) =>
        Promise.resolve({ ...savedDelivery, ...row, id: row.id ?? 'd1' }),
      ),
      findOne: jest.fn(() => Promise.resolve(savedDelivery)),
      count: jest.fn(() => Promise.resolve(0)),
    };
    const campaignRepository = {
      findOne: jest.fn(() => Promise.resolve(campaign)),
      save: jest.fn((row: MarketingEmailCampaign) => Promise.resolve(row)),
    };
    const emailService = { send: jest.fn(() => Promise.resolve({ id: 're_1' })) };
    const service = new MarketingEmailSendService(
      {
        get: (key: string) => (key === 'jwt.secret' ? 'secret' : 'http://localhost:3000'),
      } as ConfigService,
      emailService as unknown as EmailService,
      {
        listAllAudienceCustomerIds: jest.fn(() => Promise.resolve([customer])),
      } as unknown as MarketingEmailAudienceService,
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      deliveryRepository as unknown as Repository<MarketingEmailDelivery>,
      { findOne: jest.fn(() => Promise.resolve(customer)) } as unknown as Repository<Customer>,
    );

    const result = await service.startCampaignSend('camp-1');

    expect(deliveryRepository.delete).toHaveBeenCalledWith({ campaignId: 'camp-1' });
    expect(emailService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'a@example.com',
        forceSend: true,
      }),
    );
    expect(result.status).toBe(MarketingCampaignStatus.SENT);
    expect(result.scheduledAt).toBeNull();
  });

  it('rejects a second send while the campaign is already sending', async () => {
    const listAllAudienceCustomerIds = jest.fn();
    const service = new MarketingEmailSendService(
      {
        get: (key: string) => (key === 'jwt.secret' ? 'secret' : 'http://localhost:3000'),
      } as ConfigService,
      { send: jest.fn() } as unknown as EmailService,
      { listAllAudienceCustomerIds } as unknown as MarketingEmailAudienceService,
      {
        findOne: jest.fn(() =>
          Promise.resolve({
            id: 'camp-1',
            status: MarketingCampaignStatus.SENDING,
          }),
        ),
      } as unknown as Repository<MarketingEmailCampaign>,
      {} as Repository<MarketingEmailDelivery>,
      {} as Repository<Customer>,
    );

    await expect(service.startCampaignSend('camp-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(listAllAudienceCustomerIds).not.toHaveBeenCalled();
  });

  it('keeps a campaign sent when some deliveries fail and others succeed', async () => {
    const campaign = {
      id: 'camp-1',
      status: MarketingCampaignStatus.DRAFT,
      subject: 'Hello',
      previewText: null,
      bodyHtml: '<p>Hi</p>',
      scheduledAt: null,
    } as MarketingEmailCampaign;
    const deliveryRepository = {
      delete: jest.fn(() => Promise.resolve({ affected: 0 })),
      create: jest.fn((row: Partial<MarketingEmailDelivery>) => row),
      save: jest.fn((row: MarketingEmailDelivery) =>
        Promise.resolve({ ...row, id: row.id ?? 'd1' }),
      ),
      findOne: jest.fn(() => Promise.resolve(null)),
      update: jest.fn(() => Promise.resolve({ affected: 1 })),
      count: jest.fn(({ where }: { where: { status: MarketingDeliveryStatus } }) => {
        if (where.status === MarketingDeliveryStatus.QUEUED) {
          return Promise.resolve(0);
        }
        if (where.status === MarketingDeliveryStatus.FAILED) {
          return Promise.resolve(1);
        }
        return Promise.resolve(2);
      }),
    };
    const campaignRepository = {
      findOne: jest.fn(() => Promise.resolve(campaign)),
      save: jest.fn((row: MarketingEmailCampaign) => Promise.resolve(row)),
    };
    const service = new MarketingEmailSendService(
      {
        get: (key: string) => (key === 'jwt.secret' ? 'secret' : 'http://localhost:3000'),
      } as ConfigService,
      { send: jest.fn() } as unknown as EmailService,
      {
        listAllAudienceCustomerIds: jest.fn(() =>
          Promise.resolve([
            {
              id: 'c1',
              email: 'a@example.com',
            } as Customer,
          ]),
        ),
      } as unknown as MarketingEmailAudienceService,
      campaignRepository as unknown as Repository<MarketingEmailCampaign>,
      deliveryRepository as unknown as Repository<MarketingEmailDelivery>,
      {} as Repository<Customer>,
    );

    const result = await service.startCampaignSend('camp-1');

    expect(result.status).toBe(MarketingCampaignStatus.SENT);
  });
});
