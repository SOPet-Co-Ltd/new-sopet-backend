import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository, SelectQueryBuilder } from 'typeorm';
import { Customer } from '../../database/entities/customer.entity';
import { MarketingEmailCampaign } from '../../database/entities/marketing-email-campaign.entity';
import { MarketingEmailSegment } from '../../database/entities/marketing-email-segment.entity';
import { DataSource } from '../../database/entities/enums/data-source.enums';
import { MarketingCampaignAudience } from '../../database/entities/enums/marketing-email.enums';
import { MarketingSegmentFilterJson } from './marketing-segment-filter.types';
import { OrderStatus } from '../../database/entities/enums/order.enums';
import {
  guestPhoneMatchesCustomerSql,
  normalizedGuestPhoneSql,
} from '../../common/sql/buyer-identity.sql';
import { guestPhoneLookupValues } from '../../common/utils/phone.util';
import { applyDefaultMarketingInterest } from './marketing-email-consent.service';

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

const GUEST_RECIPIENT_PREFIX = 'guest:';

export function marketingGuestRecipientId(phone: string): string {
  return `${GUEST_RECIPIENT_PREFIX}${phone}`;
}

export function isMarketingGuestRecipientId(id: string): boolean {
  return id.startsWith(GUEST_RECIPIENT_PREFIX);
}

function guestPhonesFromCustomerIds(customerIds: string[] | undefined): string[] | null {
  if (!customerIds) {
    return null;
  }
  return customerIds
    .filter((id) => isMarketingGuestRecipientId(id))
    .map((id) => id.slice(GUEST_RECIPIENT_PREFIX.length))
    .filter((phone) => phone.length > 0);
}

function isUsableMarketingEmail(email: string | null | undefined): email is string {
  const trimmed = email?.trim();
  if (!trimmed || trimmed.length > 254 || /[<>]/.test(trimmed)) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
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

  private async loadGuestRecipients(filter: MarketingSegmentFilterJson): Promise<Customer[]> {
    const guestPhones = guestPhonesFromCustomerIds(filter.customerIds);
    if (guestPhones && guestPhones.length === 0) {
      return [];
    }

    const params: unknown[] = [];
    const conditions = [
      'g.phone_key IS NOT NULL',
      `NOT EXISTS (
        SELECT 1 FROM customers c
        WHERE ${guestPhoneMatchesCustomerSql('g.phone_key')}
      )`,
      "NULLIF(BTRIM(COALESCE(g.email, '')), '') IS NOT NULL",
    ];

    if (filter.registeredWithinDays != null && filter.registeredWithinDays > 0) {
      params.push(filter.registeredWithinDays);
      conditions.push(`g.first_seen >= NOW() - ($${params.length}::int * INTERVAL '1 day')`);
    }
    if (filter.hasPaidOrder === true) {
      conditions.push('g.has_paid_order = true');
    }
    if (filter.neverOrdered === true) {
      conditions.push('g.has_paid_order = false');
    }
    if (guestPhones) {
      params.push(guestPhones);
      conditions.push(`g.phone_key = ANY($${params.length}::text[])`);
    }

    const paidList = PAID_PATH_STATUSES.map((status) => `'${status}'`).join(', ');
    const phoneExpr = normalizedGuestPhoneSql('o.guest_phone');
    const rows: Array<{
      phone: string;
      email: string;
      fullName: string | null;
      createdAt: Date | string;
    }> = await this.customerRepository.query(
      `
      SELECT
        g.phone_key AS phone,
        g.email,
        g.full_name AS "fullName",
        g.first_seen AS "createdAt"
      FROM (
        SELECT
          ${phoneExpr} AS phone_key,
          (ARRAY_AGG(NULLIF(BTRIM(o.guest_email), '') ORDER BY o.created_at DESC)
            FILTER (WHERE NULLIF(BTRIM(o.guest_email), '') IS NOT NULL))[1] AS email,
          (ARRAY_AGG(NULLIF(BTRIM(o.guest_name), '') ORDER BY o.created_at DESC)
            FILTER (WHERE NULLIF(BTRIM(o.guest_name), '') IS NOT NULL))[1] AS full_name,
          MIN(o.created_at) AS first_seen,
          BOOL_OR(o.status IN (${paidList})) AS has_paid_order
        FROM orders o
        WHERE o.customer_id IS NULL
        GROUP BY 1
      ) g
      WHERE ${conditions.join(' AND ')}
      `,
      params,
    );

    return rows.flatMap((row) => {
      if (!isUsableMarketingEmail(row.email)) {
        return [];
      }
      return [
        {
          id: marketingGuestRecipientId(row.phone),
          phone: row.phone,
          email: row.email.trim(),
          fullName: row.fullName?.trim() || null,
          createdAt: new Date(row.createdAt),
          marketingEmailOptIn: true,
          isActive: true,
          deletedAt: null,
        } as Customer,
      ];
    });
  }

  private async listDistinctRecipients(
    filter: MarketingSegmentFilterJson,
    page: number,
    limit: number,
  ): Promise<{ items: Customer[]; total: number }> {
    const qb = this.applySegmentFilter(this.baseEligibleQuery(), filter);
    const accounts = await qb.clone().orderBy('customer.created_at', 'DESC').getMany();
    const guests = await this.loadGuestRecipients(filter);
    const deduped = pickOneCustomerPerEmail([...accounts, ...guests]);
    const items = deduped.slice((page - 1) * limit, page * limit);
    return { items, total: deduped.length };
  }

  private async persistGuestRecipient(guest: Customer): Promise<Customer> {
    const phone = guest.phone;
    const existing = await this.customerRepository.findOne({
      where: { phone: In(guestPhoneLookupValues(phone)), deletedAt: IsNull() },
    });
    if (existing) {
      if (!existing.email?.trim() && isUsableMarketingEmail(guest.email)) {
        existing.email = guest.email.trim();
      }
      applyDefaultMarketingInterest(existing);
      return this.customerRepository.save(existing);
    }

    const created = this.customerRepository.create({
      phone,
      fullName: guest.fullName,
      email: guest.email,
      isVerified: false,
      isActive: true,
      marketingEmailOptIn: true,
      marketingEmailOptInAt: new Date(),
      source: DataSource.PLATFORM,
    });
    return this.customerRepository.save(created);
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
    const { total } = await this.listDistinctRecipients(filter, 1, 1);
    return total;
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
    const { items } = await this.listDistinctRecipients(filter, 1, Number.MAX_SAFE_INTEGER);
    const persisted: Customer[] = [];
    for (const recipient of items) {
      if (isMarketingGuestRecipientId(recipient.id)) {
        persisted.push(await this.persistGuestRecipient(recipient));
      } else {
        persisted.push(recipient);
      }
    }
    return persisted.sort((left, right) => left.id.localeCompare(right.id));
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
