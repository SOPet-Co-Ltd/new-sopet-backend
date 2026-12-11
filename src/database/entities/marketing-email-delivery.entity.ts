import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  MarketingAutomationKey,
  MarketingDeliverySource,
  MarketingDeliveryStatus,
} from './enums/marketing-email.enums';
import { MarketingEmailCampaign } from './marketing-email-campaign.entity';
import { Customer } from './customer.entity';

@Entity('marketing_email_deliveries')
@Index(['campaignId', 'customerId'], { unique: true, where: 'campaign_id IS NOT NULL' })
@Index(['automationKey', 'dedupeKey'], { unique: true, where: 'automation_key IS NOT NULL' })
@Index(['resendEmailId'], { where: 'resend_email_id IS NOT NULL' })
export class MarketingEmailDelivery {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({
    name: 'source_type',
    type: 'enum',
    enum: MarketingDeliverySource,
  })
  sourceType!: MarketingDeliverySource;

  @Column({ name: 'campaign_id', type: 'uuid', nullable: true })
  campaignId!: string | null;

  @Column({
    name: 'automation_key',
    type: 'enum',
    enum: MarketingAutomationKey,
    nullable: true,
  })
  automationKey!: MarketingAutomationKey | null;

  @Column({ name: 'dedupe_key', type: 'varchar', length: 255, nullable: true })
  dedupeKey!: string | null;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @Column({ type: 'varchar', length: 255 })
  email!: string;

  @Column({
    type: 'enum',
    enum: MarketingDeliveryStatus,
    default: MarketingDeliveryStatus.QUEUED,
  })
  status!: MarketingDeliveryStatus;

  @Column({ name: 'resend_email_id', type: 'varchar', length: 64, nullable: true })
  resendEmailId!: string | null;

  @Column({ name: 'skip_reason', type: 'varchar', length: 255, nullable: true })
  skipReason!: string | null;

  @Column({ name: 'fail_reason', type: 'varchar', length: 500, nullable: true })
  failReason!: string | null;

  @Column({ name: 'sent_at', type: 'timestamp', nullable: true })
  sentAt!: Date | null;

  @Column({ name: 'delivered_at', type: 'timestamp', nullable: true })
  deliveredAt!: Date | null;

  @Column({ name: 'opened_at', type: 'timestamp', nullable: true })
  openedAt!: Date | null;

  @Column({ name: 'clicked_at', type: 'timestamp', nullable: true })
  clickedAt!: Date | null;

  @Column({ name: 'bounced_at', type: 'timestamp', nullable: true })
  bouncedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne(() => MarketingEmailCampaign, { nullable: true })
  @JoinColumn({ name: 'campaign_id' })
  campaign!: MarketingEmailCampaign | null;

  @ManyToOne(() => Customer)
  @JoinColumn({ name: 'customer_id' })
  customer!: Customer;
}
