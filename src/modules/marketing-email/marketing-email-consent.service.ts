import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import { verifyMarketingUnsubscribeToken } from './marketing-unsubscribe.util';

export type MarketingInterestState = {
  email?: string | null;
  marketingEmailOptIn?: boolean;
  marketingEmailOptInAt?: Date | null;
  marketingEmailUnsubscribedAt?: Date | null;
};

/**
 * Customers with an email are interested until they opt out.
 * A prior opt-in timestamp or unsubscribe timestamp means they already chose.
 */
export function applyDefaultMarketingInterest(customer: MarketingInterestState): boolean {
  if (!customer.email?.trim()) {
    return false;
  }
  if (customer.marketingEmailOptIn) {
    return false;
  }
  if (customer.marketingEmailUnsubscribedAt || customer.marketingEmailOptInAt) {
    return false;
  }
  customer.marketingEmailOptIn = true;
  customer.marketingEmailOptInAt = new Date();
  return true;
}

@Injectable()
export class MarketingEmailConsentService {
  private readonly unsubscribeSecret: string;

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
  ) {
    this.unsubscribeSecret = this.configService.get<string>('jwt.secret')!;
  }

  async applyProfileOptInChange(
    customer: Customer,
    marketingEmailOptIn: boolean,
  ): Promise<Customer> {
    if (marketingEmailOptIn) {
      if (!customer.email?.trim()) {
        throw new BadRequestException({
          code: 'MARKETING_OPT_IN_REQUIRES_EMAIL',
          message: 'ต้องเพิ่มอีเมลในบัญชีก่อนสมัครรับข่าวสาร',
        });
      }
      customer.marketingEmailOptIn = true;
      customer.marketingEmailOptInAt = new Date();
      customer.marketingEmailUnsubscribedAt = null;
      return this.customerRepository.save(customer);
    }

    customer.marketingEmailOptIn = false;
    customer.marketingEmailUnsubscribedAt = new Date();
    return this.customerRepository.save(customer);
  }

  async unsubscribeByToken(token: string): Promise<boolean> {
    const customerId = verifyMarketingUnsubscribeToken(token, this.unsubscribeSecret);
    if (!customerId) {
      throw new BadRequestException({
        code: 'INVALID_UNSUBSCRIBE_TOKEN',
        message: 'ลิงก์ยกเลิกการรับข่าวสารไม่ถูกต้อง',
      });
    }
    const customer = await this.customerRepository.findOne({ where: { id: customerId } });
    if (!customer) {
      return true;
    }
    if (!customer.marketingEmailOptIn && customer.marketingEmailUnsubscribedAt) {
      return true;
    }
    customer.marketingEmailOptIn = false;
    customer.marketingEmailUnsubscribedAt = new Date();
    await this.customerRepository.save(customer);
    return true;
  }
}
