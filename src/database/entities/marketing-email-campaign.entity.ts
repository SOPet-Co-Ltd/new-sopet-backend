import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MarketingCampaignAudience, MarketingCampaignStatus } from './enums/marketing-email.enums';
import { MarketingEmailTemplate } from './marketing-email-template.entity';
import { MarketingEmailSegment } from './marketing-email-segment.entity';

@Entity('marketing_email_campaigns')
export class MarketingEmailCampaign {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'text' })
  subject!: string;

  @Column({ name: 'preview_text', type: 'varchar', length: 500, nullable: true })
  previewText!: string | null;

  @Column({ name: 'body_html', type: 'text' })
  bodyHtml!: string;

  @Column({ name: 'template_id', type: 'uuid', nullable: true })
  templateId!: string | null;

  @Column({
    type: 'enum',
    enum: MarketingCampaignStatus,
    default: MarketingCampaignStatus.DRAFT,
  })
  status!: MarketingCampaignStatus;

  @Column({
    type: 'enum',
    enum: MarketingCampaignAudience,
    default: MarketingCampaignAudience.ALL_SUBSCRIBERS,
  })
  audience!: MarketingCampaignAudience;

  @Column({ name: 'segment_id', type: 'uuid', nullable: true })
  segmentId!: string | null;

  @Column({ name: 'manual_customer_ids', type: 'uuid', array: true, default: [] })
  manualCustomerIds!: string[];

  @Column({ name: 'scheduled_at', type: 'timestamp', nullable: true })
  scheduledAt!: Date | null;

  @Column({ name: 'started_at', type: 'timestamp', nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'completed_at', type: 'timestamp', nullable: true })
  completedAt!: Date | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne(() => MarketingEmailTemplate, { nullable: true })
  @JoinColumn({ name: 'template_id' })
  template!: MarketingEmailTemplate | null;

  @ManyToOne(() => MarketingEmailSegment, { nullable: true })
  @JoinColumn({ name: 'segment_id' })
  segment!: MarketingEmailSegment | null;
}
