import { Repository } from 'typeorm';
import {
  isEmptyMarketingAudience,
  MarketingEmailAudienceService,
  marketingGuestRecipientId,
  pickOneCustomerPerEmail,
} from './marketing-email-audience.service';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingCampaignAudience } from '../../database/entities/enums/marketing-email.enums';

describe('isEmptyMarketingAudience', () => {
  it('treats an empty manual list and contradictory order rules as nobody', () => {
    expect(isEmptyMarketingAudience({ customerIds: [] })).toBe(true);
    expect(isEmptyMarketingAudience({ hasPaidOrder: true, neverOrdered: true })).toBe(true);
    expect(isEmptyMarketingAudience({})).toBe(false);
    expect(isEmptyMarketingAudience({ customerIds: ['id-1'] })).toBe(false);
  });
});

describe('pickOneCustomerPerEmail', () => {
  it('keeps one customer per normalized email and prefers a display name', () => {
    const older = {
      id: 'a',
      email: 'svac.mai@gmail.com',
      fullName: null,
      createdAt: new Date('2024-01-01'),
    } as Customer;
    const newerNamed = {
      id: 'b',
      email: 'SVAC.MAI@gmail.com',
      fullName: 'Sueksit Vachirakumthorn',
      createdAt: new Date('2025-01-01'),
    } as Customer;

    const result = pickOneCustomerPerEmail([older, newerNamed]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b');
    expect(result[0].fullName).toBe('Sueksit Vachirakumthorn');
  });
});

describe('MarketingEmailAudienceService', () => {
  it('baseEligibleQuery applies opt-in and email filters', () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
    };
    const customerRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    } as unknown as Repository<Customer>;
    const service = new MarketingEmailAudienceService(
      customerRepo,
      {} as Repository<MarketingEmailSegment>,
    );
    service.baseEligibleQuery();
    expect(qb.andWhere).toHaveBeenCalledWith('customer.marketing_email_opt_in = true');
    expect(qb.andWhere).toHaveBeenCalledWith("NULLIF(BTRIM(customer.email), '') IS NOT NULL");
  });

  it('resolveFilterForCampaign uses manual ids', async () => {
    const service = new MarketingEmailAudienceService(
      {} as Repository<Customer>,
      {} as Repository<MarketingEmailSegment>,
    );
    const filter = await service.resolveFilterForCampaign({
      audience: MarketingCampaignAudience.MANUAL,
      manualCustomerIds: ['id-1'],
      segmentId: null,
    } as never);
    expect(filter.customerIds).toEqual(['id-1']);
  });

  it('does not query when a manual audience has no customers', async () => {
    const createQueryBuilder = jest.fn();
    const customerRepo = {
      createQueryBuilder,
    } as unknown as Repository<Customer>;
    const service = new MarketingEmailAudienceService(
      customerRepo,
      {} as Repository<MarketingEmailSegment>,
    );

    await expect(service.previewSegment({ customerIds: [] }, 1, 20)).resolves.toEqual({
      items: [],
      total: 0,
    });
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it('includes a guest checkout that has an email and no account', async () => {
    const account = {
      id: 'member-1',
      email: 'member@example.com',
      fullName: 'Member',
      phone: '0811111111',
      createdAt: new Date('2024-01-01'),
    } as Customer;
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      clone: jest.fn(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([account]),
    };
    qb.clone.mockReturnValue(qb);
    const customerRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      query: jest.fn().mockResolvedValue([
        {
          phone: '0812345678',
          email: 'guest@example.com',
          fullName: 'Guest Buyer',
          createdAt: '2025-06-01T00:00:00.000Z',
        },
      ]),
    } as unknown as Repository<Customer>;
    const service = new MarketingEmailAudienceService(
      customerRepo,
      {} as Repository<MarketingEmailSegment>,
    );

    const preview = await service.previewSegment({}, 1, 10);

    expect(preview.total).toBe(2);
    expect(preview.items.map((item) => item.email)).toEqual([
      'guest@example.com',
      'member@example.com',
    ]);
    expect(preview.items[0].id).toBe(marketingGuestRecipientId('0812345678'));
  });

  it('creates an opted-in account for a guest recipient when sending', async () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      clone: jest.fn(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    qb.clone.mockReturnValue(qb);
    const customerRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      query: jest.fn().mockResolvedValue([
        {
          phone: '0812345678',
          email: 'guest@example.com',
          fullName: 'Guest Buyer',
          createdAt: '2025-06-01T00:00:00.000Z',
        },
      ]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: Partial<Customer>) => value),
      save: jest.fn((value: Partial<Customer>) =>
        Promise.resolve({ ...value, id: 'created-guest' }),
      ),
    } as unknown as Repository<Customer>;
    const service = new MarketingEmailAudienceService(
      customerRepo,
      {} as Repository<MarketingEmailSegment>,
    );

    const recipients = await service.listAllAudienceCustomerIds({
      audience: MarketingCampaignAudience.ALL_SUBSCRIBERS,
      segmentId: null,
      manualCustomerIds: [],
    } as never);

    expect(recipients).toEqual([
      expect.objectContaining({
        id: 'created-guest',
        phone: '0812345678',
        email: 'guest@example.com',
        marketingEmailOptIn: true,
        isVerified: false,
      }),
    ]);
  });
});
