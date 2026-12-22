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

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deletedAt!: Date | null;
}
