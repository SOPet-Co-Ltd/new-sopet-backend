import { Repository } from 'typeorm';
import {
  isEmptyMarketingAudience,
  MarketingEmailAudienceService,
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
});
