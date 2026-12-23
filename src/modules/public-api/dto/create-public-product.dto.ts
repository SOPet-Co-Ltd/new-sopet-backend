import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { ProductListingKind } from '../../../database/entities/product.entity';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PUBLIC_API_MAX_PRODUCT_IMAGES } from '../../storage/upload.rules';

/**
 * A parent "variant" — an option group / dimension such as "สี" (Color) or
 * "ขนาด" (Size). It only declares the option name and its possible values; it
 * does NOT carry sku/stock/price (those live on the variant items).
 */
export class PublicVariantGroupDto {
  @ApiProperty({
    description: 'Option group name / dimension (ชื่อตัวเลือก), e.g. "สี"',
    example: 'สี',
    minLength: 1,
    maxLength: 100,
  })
  @IsNotEmpty()
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({
    description: 'Possible values for this option group (ค่าตัวเลือก)',
    example: ['แดง', 'น้ำเงิน'],
    type: [String],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  values!: string[];
}

/**
 * A child "variant item" — one concrete, purchasable combination that selects a
 * value from each variant group. This is where sku, stock, and price live. Each
 * item maps to one ProductVariant row in the database.
 */
export class PublicVariantItemDto {
  @ApiProperty({
    description: 'Stock keeping unit, unique per store (SKU)',
    example: 'CAT-ORG-2KG-RED-S',
    minLength: 1,
    maxLength: 100,
  })
  @IsNotEmpty()
  @IsString()
  @Length(1, 100)
  sku!: string;

  @ApiPropertyOptional({
    description: 'Optional product barcode (บาร์โค้ดสินค้า); duplicates allowed',
    example: '8851234567890',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @Length(0, 64)
  barcode?: string;

  @ApiProperty({
    description: 'Inventory quantity in stock (จำนวนสต็อก)',
    example: 120,
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  stock!: number;

  @ApiProperty({
    description: 'Absolute price for this variant item in THB (ราคา)',
    example: 499,
    minimum: 0,
  })
  @IsNumber()
  @Min(0)
  price!: number;

  @ApiPropertyOptional({
    description:
      'Original / compare-at price in THB for strikethrough on this SKU (falls back to product compareAtPrice when omitted)',
    example: 599,
    minimum: 0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  compareAtPrice?: number;

  @ApiProperty({
    description:
      'Selected option value for each variant group (maps group name → value). Must include every declared variant group.',
    example: { สี: 'แดง', ขนาด: 'S' },
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsObject()
  options!: Record<string, string>;
}

export class CreatePublicProductDto {
  @ApiProperty({
    description: 'Product name (ชื่อสินค้า)',
    example: 'อาหารแมวออร์แกนิค 2kg',
    minLength: 1,
    maxLength: 255,
  })
  @IsNotEmpty()
  @IsString()
  @Length(1, 255)
  name!: string;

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
      'Category name (ชื่อหมวดหมู่). Must already exist and be approved; matched case-insensitively. Unknown names return 400.',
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
      'Tag names. Each must already exist and be approved; matched case-insensitively. Unknown names return 400.',
    example: ['ออร์แกนิค', 'เกรดพรีเมียม'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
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
      'Product image source URLs. The server downloads each URL, validates (jpeg/png/webp/gif, max 5 MB), converts to WebP, stores in the object bucket, and persists only the storage URL — source URLs are never saved. Max 10 images; first becomes the thumbnail. Any download/validation failure fails the whole create.',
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
    description:
      'Product-level original / compare-at price in THB (fallback strikethrough when a variant has no compareAtPrice)',
    example: 599,
    minimum: 0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  compareAtPrice?: number;

  @ApiPropertyOptional({
    description:
      'Public browse visibility. `normal` (default) appears on home and recommendations; `special` is search-only.',
    enum: ProductListingKind,
    example: ProductListingKind.NORMAL,
  })
  @IsOptional()
  @IsEnum(ProductListingKind)
  listingKind?: ProductListingKind;

  @ApiProperty({
    description:
      'Variant option groups (parent variants). At least one is required. Each declares a dimension and its values, not sku/stock/price.',
    type: [PublicVariantGroupDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PublicVariantGroupDto)
  variants!: PublicVariantGroupDto[];

  @ApiProperty({
    description:
      'Variant items (child combinations). At least one is required. Each carries sku/stock/price and selects a value from every variant group.',
    type: [PublicVariantItemDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PublicVariantItemDto)
  variantItems!: PublicVariantItemDto[];
}
