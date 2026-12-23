import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';
import { ProductListingKind } from '../../../database/entities/product.entity';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PUBLIC_API_MAX_PRODUCT_IMAGES } from '../../storage/upload.rules';

export class UpdatePublicProductDto {
  @ApiPropertyOptional({
    description: 'Product name (ชื่อสินค้า)',
    example: 'อาหารแมวออร์แกนิค 2kg',
    minLength: 1,
    maxLength: 255,
  })
  @IsOptional()
  @IsNotEmpty()
  @IsString()
  @Length(1, 255)
  name?: string;

  @ApiPropertyOptional({
    description: 'Product description (รายละเอียด)',
    example: 'อาหารแมวเกรดพรีเมียม',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'Warning text (คำเตือน)',
    example: 'เก็บในที่แห้ง หลีกเลี่ยงแสงแดด',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @Length(0, 1000)
  warning?: string;

  @ApiPropertyOptional({
    description: 'Expiry date (วันหมดอายุ) in ISO 8601 date format YYYY-MM-DD',
    example: '2026-12-31',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'expiryDate must be in YYYY-MM-DD format',
  })
  expiryDate?: string;

  @ApiPropertyOptional({
    description:
      'Category name (ชื่อหมวดหมู่). Must already exist and be approved; matched case-insensitively.',
    example: 'อาหารแมว',
    minLength: 1,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  category?: string;

  @ApiPropertyOptional({
    description:
      'Tag names. Each must already exist and be approved; matched case-insensitively. Replaces the full tag set when sent.',
    example: ['ออร์แกนิค', 'เกรดพรีเมียม'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(0)
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({
    description:
      'Pet type name (ชื่อประเภทสัตว์เลี้ยง). Must already exist and be approved; matched case-insensitively.',
    example: 'แมว',
    minLength: 1,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  petType?: string;

  @ApiPropertyOptional({
    description:
      'Brand name (ชื่อแบรนด์). Must already exist and be approved; matched case-insensitively.',
    example: 'Royal Canin',
    minLength: 1,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  brand?: string;

  @ApiPropertyOptional({
    description:
      'Replace the full product image set. Same download/store rules as create (max 10, 5 MB each, jpeg/png/webp/gif). Source URLs are never saved. Send an empty array to clear all images. Omitted = leave images unchanged.',
    example: ['https://cdn.example.com/catalog/cat-food-1.jpg'],
    type: [String],
    maxItems: PUBLIC_API_MAX_PRODUCT_IMAGES,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PUBLIC_API_MAX_PRODUCT_IMAGES)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { each: true })
  images?: string[];

  @ApiPropertyOptional({
    description: 'Product-level original / compare-at price in THB; send null to clear',
    example: 599,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @IsNumber()
  @Min(0)
  compareAtPrice?: number | null;

  @ApiPropertyOptional({
    description:
      'Public browse visibility. `normal` on home and recommendations; `special` is search-only.',
    enum: ProductListingKind,
    example: ProductListingKind.NORMAL,
  })
  @IsOptional()
  @IsEnum(ProductListingKind)
  listingKind?: ProductListingKind;
}

export class UpdatePublicVariantDto {
  @ApiPropertyOptional({
    description: 'Inventory quantity in stock (จำนวนสต็อก)',
    example: 120,
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number;

  @ApiPropertyOptional({
    description: 'Absolute price for this variant in THB (ราคา)',
    example: 499,
    minimum: 0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @ApiPropertyOptional({
    description: 'Optional product barcode (บาร์โค้ดสินค้า); send empty string to clear',
    example: '8851234567890',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @Length(0, 64)
  barcode?: string;

  @ApiPropertyOptional({
    description: 'Original / compare-at price in THB for this SKU; send null to clear',
    example: 599,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @IsNumber()
  @Min(0)
  compareAtPrice?: number | null;
}
