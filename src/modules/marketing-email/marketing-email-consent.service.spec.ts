import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import {
  applyDefaultMarketingInterest,
  MarketingEmailConsentService,
} from './marketing-email-consent.service';

describe('MarketingEmailConsentService', () => {
  let service: MarketingEmailConsentService;
  let customerRepo: jest.Mocked<Pick<Repository<Customer>, 'save' | 'findOne'>>;

  beforeEach(() => {
    customerRepo = {
      save: jest.fn((c: Customer) => Promise.resolve(c)),
      findOne: jest.fn(),
    };
    service = new MarketingEmailConsentService(
      { get: () => 'jwt-test-secret' } as ConfigService,
      customerRepo as Repository<Customer>,
    );
  });

  it('rejects opt-in without email', async () => {
    const customer = {
      id: 'c1',
      email: null,
      marketingEmailOptIn: false,
    } as Customer;
    await expect(service.applyProfileOptInChange(customer, true)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('records first opt-in without sending an automatic email', async () => {
    const customer = {
      id: 'c1',
      email: 'a@example.com',
      marketingEmailOptIn: false,
      isActive: true,
    } as Customer;
    const saved = await service.applyProfileOptInChange(customer, true);
    expect(saved.marketingEmailOptIn).toBe(true);
    expect(saved.marketingEmailOptInAt).toBeInstanceOf(Date);
    expect(customerRepo.save).toHaveBeenCalled();
  });

  it('records an explicit profile opt-out', async () => {
    const customer = {
      id: 'c1',
      email: 'a@example.com',
      marketingEmailOptIn: true,
      marketingEmailOptInAt: new Date('2026-01-01'),
    } as Customer;
    const saved = await service.applyProfileOptInChange(customer, false);
    expect(saved.marketingEmailOptIn).toBe(false);
    expect(saved.marketingEmailUnsubscribedAt).toBeInstanceOf(Date);
  });

  it('opts in a customer with an email who has not chosen yet', () => {
    const customer = {
      email: 'a@example.com',
      marketingEmailOptIn: false,
      marketingEmailOptInAt: null,
      marketingEmailUnsubscribedAt: null,
    };
    expect(applyDefaultMarketingInterest(customer)).toBe(true);
    expect(customer.marketingEmailOptIn).toBe(true);
    expect(customer.marketingEmailOptInAt).toBeInstanceOf(Date);
  });

  it('leaves someone who already opted out unchanged', () => {
    const customer = {
      email: 'a@example.com',
      marketingEmailOptIn: false,
      marketingEmailOptInAt: new Date('2026-01-01'),
      marketingEmailUnsubscribedAt: new Date('2026-02-01'),
    };
    expect(applyDefaultMarketingInterest(customer)).toBe(false);
    expect(customer.marketingEmailOptIn).toBe(false);
  });
});
