import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  Index,
} from 'typeorm';
import { IsEnum, IsNotEmpty, IsOptional, Length } from 'class-validator';

export type BlogPostFaqRow = {
  question: string;
  answer: string;
};

export type BlogPostRelatedLinkRow = {
  type: 'blog' | 'product';
  targetId: string;
};

export enum BlogPostStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
}

@Entity('blog_posts')
@Index(['slug'], { unique: true, where: 'deleted_at IS NULL' })
@Index(['status', 'publishedAt'])
export class BlogPost {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'title', type: 'varchar', length: 255 })
  @IsNotEmpty()
  @Length(1, 255)
  title!: string;

  @Column({ name: 'slug', type: 'varchar', length: 255 })
  @IsNotEmpty()
  @Length(1, 255)
  slug!: string;

  @Column({ name: 'excerpt', type: 'varchar', length: 500 })
  @IsNotEmpty()
  @Length(1, 500)
  excerpt!: string;

  @Column({ name: 'body_markdown', type: 'text' })
  @IsNotEmpty()
  bodyMarkdown!: string;

  @Column({ name: 'cover_image_url', type: 'varchar', length: 500, nullable: true })
  @IsOptional()
  coverImageUrl!: string | null;

  @Column({
    name: 'status',
    type: 'varchar',
    length: 20,
    default: BlogPostStatus.DRAFT,
  })
  @IsEnum(BlogPostStatus)
  status!: BlogPostStatus;

  @Column({ name: 'published_at', type: 'timestamp', nullable: true })
  publishedAt!: Date | null;

  @Column({ name: 'tags', type: 'text', array: true, default: [] })
  tags!: string[];

  @Column({ name: 'auto_tags', type: 'text', array: true, default: [] })
  autoTags!: string[];

  @Column({ name: 'author_name', type: 'varchar', length: 50, default: 'Sopet' })
  authorName!: string;

  @Column({ name: 'related_links', type: 'jsonb', default: [] })
  relatedLinks!: BlogPostRelatedLinkRow[];

  @Column({ name: 'seo_title', type: 'varchar', length: 70, nullable: true })
  seoTitle!: string | null;

  @Column({ name: 'seo_description', type: 'varchar', length: 160, nullable: true })
  seoDescription!: string | null;

  @Column({ name: 'faqs', type: 'jsonb', default: [] })
  faqs!: BlogPostFaqRow[];

  @Column({ name: 'custom_json_ld', type: 'text', nullable: true })
  customJsonLd!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deletedAt!: Date | null;
}
