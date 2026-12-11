import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MarketingAutomationKey } from './enums/marketing-email.enums';

@Entity('marketing_email_automations')
export class MarketingEmailAutomation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({
    type: 'enum',
    enum: MarketingAutomationKey,
    unique: true,
  })
  key!: MarketingAutomationKey;

  @Column({ type: 'boolean', default: false })
  enabled!: boolean;

  @Column({ name: 'delay_minutes', type: 'int', default: 0 })
  delayMinutes!: number;

  @Column({ type: 'text' })
  subject!: string;

  @Column({ name: 'preview_text', type: 'varchar', length: 500, nullable: true })
  previewText!: string | null;

  @Column({ name: 'body_html', type: 'text' })
  bodyHtml!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;
}
