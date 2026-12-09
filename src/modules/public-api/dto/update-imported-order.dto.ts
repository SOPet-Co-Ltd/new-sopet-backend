import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CreateImportedOrderItemDto } from './create-imported-order.dto';

export class UpdateImportedOrderDto {
  @ApiPropertyOptional({ example: 'OLD-10042' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  externalOrderNumber?: string;

  @ApiPropertyOptional({ example: '2024-06-15T10:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  placedAt?: string;

  @ApiPropertyOptional({
    description: 'Imported customer id, or null to clear',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  customerId?: string | null;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingFee?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ type: [CreateImportedOrderItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateImportedOrderItemDto)
  items?: CreateImportedOrderItemDto[];
}
