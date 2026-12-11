import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { MarketingCampaignAudience } from '../../database/entities/enums/marketing-email.enums';
import { MarketingSegmentFilterJson } from './marketing-segment-filter.types';
import { OrderStatus } from '../../database/entities/enums/order.enums';

const PAID_PATH_STATUSES = [
  OrderStatus.PAID,
  OrderStatus.PROCESSING,
  OrderStatus.ON_HOLD,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
];

/** Empty manual lists and contradictory order rules match nobody. */
export function isEmptyMarketingAudience(filter: MarketingSegmentFilterJson): boolean {
  if (filter.customerIds && filter.customerIds.length === 0) {
    return true;
  }
  return filter.hasPaidOrder === true && filter.neverOrdered === true;
}

export function normalizeMarketingEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

/** One inbox per campaign: keep the newest eligible account per normalized email. */
export function pickOneCustomerPerEmail(customers: Customer[]): Customer[] {
  const byEmail = new Map<string, Customer>();
  for (const customer of customers) {
    const email = customer.email?.trim();
    if (!email) {
      continue;
    }
    const key = normalizeMarketingEmailKey(email);
    const existing = byEmail.get(key);
    if (!existing) {
      byEmail.set(key, customer);
      continue;
    }
    const existingName = existing.fullName?.trim();
    const candidateName = customer.fullName?.trim();
    if (!existingName && candidateName) {
      byEmail.set(key, customer);
      continue;
    }
    if (existingName && !candidateName) {
      continue;
    }
    const existingCreated = existing.createdAt?.getTime() ?? 0;
    const candidateCreated = customer.createdAt?.getTime() ?? 0;
    if (candidateCreated > existingCreated) {
      byEmail.set(key, customer);
    }
  }
  return [...byEmail.values()].sort(
    (left, right) => (right.createdAt?.getTime() ?? 0) - (left.createdAt?.getTime() ?? 0),
  );
}

@Injectable()
export class MarketingEmailAudienceService {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(MarketingEmailSegment)
    private readonly segmentRepository: Repository<MarketingEmailSegment>,
  ) {}

  baseEligibleQuery(): SelectQueryBuilder<Customer> {
    return this.customerRepository
      .createQueryBuilder('customer')
      .where('customer.deleted_at IS NULL')
      .andWhere('customer.is_active = true')
      .andWhere('customer.marketing_email_opt_in = true')
      .andWhere("NULLIF(BTRIM(customer.email), '') IS NOT NULL");
  }

  applySegmentFilter(
    qb: SelectQueryBuilder<Customer>,
    filter: MarketingSegmentFilterJson,
  ): SelectQueryBuilder<Customer> {
    if (filter.registeredWithinDays != null && filter.registeredWithinDays > 0) {
      qb.andWhere(`customer.created_at >= NOW() - (:days::int * INTERVAL '1 day')`, {
        days: filter.registeredWithinDays,
      });
    }

    if (isEmptyMarketingAudience(filter)) {
      qb.andWhere('1 = 0');
      return qb;
    }

    if (filter.hasPaidOrder === true) {
      qb.andWhere(
        `EXISTS (
          SELECT 1 FROM orders o
          WHERE o.customer_id = customer.id
            AND o.status IN (:...paidOrderStatuses)
        )`,
        { paidOrderStatuses: PAID_PATH_STATUSES },
      );
    }

    if (filter.neverOrdered === true) {
      qb.andWhere(
        `NOT EXISTS (
          SELECT 1 FROM orders o
          WHERE o.customer_id = customer.id
            AND o.status IN (:...neverOrderedStatuses)
        )`,
        { neverOrderedStatuses: PAID_PATH_STATUSES },
      );
    }

    if (filter.customerIds?.length) {
      qb.andWhere('customer.id IN (:...customerIds)', { customerIds: filter.customerIds });
    }

    return qb;
  }

  private async countDistinctRecipientEmails(qb: SelectQueryBuilder<Customer>): Promise<number> {
    const row = await qb
      .clone()
      .select('COUNT(DISTINCT LOWER(BTRIM(customer.email)))', 'cnt')
      .getRawOne<{ cnt: string }>();
    return Number(row?.cnt ?? 0);
  }

  private async listDistinctRecipients(
    filter: MarketingSegmentFilterJson,
    page: number,
    limit: number,
  ): Promise<{ items: Customer[]; total: number }> {
    const qb = this.applySegmentFilter(this.baseEligibleQuery(), filter);
    const total = await this.countDistinctRecipientEmails(qb);
    if (total === 0) {
      return { items: [], total: 0 };
    }
    const all = await qb.clone().orderBy('customer.created_at', 'DESC').getMany();
    const deduped = pickOneCustomerPerEmail(all);
    const items = deduped.slice((page - 1) * limit, page * limit);
    return { items, total };
  }

  async resolveFilterForCampaign(
    campaign: MarketingEmailCampaign,
  ): Promise<MarketingSegmentFilterJson> {
    if (campaign.audience === MarketingCampaignAudience.MANUAL) {
      return { customerIds: campaign.manualCustomerIds ?? [] };
    }
    if (campaign.audience === MarketingCampaignAudience.SEGMENT && campaign.segmentId) {
      const segment = await this.segmentRepository.findOne({ where: { id: campaign.segmentId } });
      return segment?.filter ?? {};
    }
    return {};
  }

  async countAudience(campaign: MarketingEmailCampaign): Promise<number> {
    const filter = await this.resolveFilterForCampaign(campaign);
    if (isEmptyMarketingAudience(filter)) {
      return 0;
    }
    const qb = this.applySegmentFilter(this.baseEligibleQuery(), filter);
    return this.countDistinctRecipientEmails(qb);
  }

  async listAudience(
    campaign: MarketingEmailCampaign,
    page: number,
    limit: number,
  ): Promise<{ items: Customer[]; total: number }> {
    const filter = await this.resolveFilterForCampaign(campaign);
    if (isEmptyMarketingAudience(filter)) {
      return { items: [], total: 0 };
    }
    return this.listDistinctRecipients(filter, page, limit);
  }

  async listAllAudienceCustomerIds(campaign: MarketingEmailCampaign): Promise<Customer[]> {
    const filter = await this.resolveFilterForCampaign(campaign);
    if (isEmptyMarketingAudience(filter)) {
      return [];
    }
    const qb = this.applySegmentFilter(this.baseEligibleQuery(), filter);
    const all = await qb.orderBy('customer.created_at', 'DESC').getMany();
    const deduped = pickOneCustomerPerEmail(all);
    return deduped.sort((left, right) => left.id.localeCompare(right.id));
  }

  async previewSegment(
    filter: MarketingSegmentFilterJson,
    page: number,
    limit: number,
  ): Promise<{ items: Customer[]; total: number }> {
    if (isEmptyMarketingAudience(filter)) {
      return { items: [], total: 0 };
    }
    return this.listDistinctRecipients(filter, page, limit);
  }

  async isCustomerEligible(customerId: string): Promise<boolean> {
    const count = await this.baseEligibleQuery()
      .andWhere('customer.id = :id', { id: customerId })
      .getCount();
    return count > 0;
  }
}
