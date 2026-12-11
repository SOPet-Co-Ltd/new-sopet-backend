import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailConsentService } from './marketing-email-consent.service';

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
});
