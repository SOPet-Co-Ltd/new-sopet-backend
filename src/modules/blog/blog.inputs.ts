import { Field, InputType, Int } from '@nestjs/graphql';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { BlogPostStatus } from '../../database/entities/blog-post.entity';

@InputType()
export class CreateBlogPostInput {
  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, 255)
  title!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  slug?: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  excerpt!: string;

  @Field()
  @IsString()
  @IsNotEmpty()
  bodyMarkdown!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @Field(() => BlogPostStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BlogPostStatus)
  status?: BlogPostStatus;
}

@InputType()
export class UpdateBlogPostInput {
  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  title?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  slug?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  excerpt?: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsString()
  bodyMarkdown?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  coverImageUrl?: string | null;

  @Field(() => BlogPostStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BlogPostStatus)
  status?: BlogPostStatus;
}

@InputType()
export class BlogPostsQueryInput {
  @Field(() => Int, { nullable: true, defaultValue: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @Field(() => Int, { nullable: true, defaultValue: 12 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
