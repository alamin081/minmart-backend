import {
  IsString, IsNotEmpty, IsOptional, IsEnum,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FieldDataType } from '../enums/field-data-type.enum';
import { IsValidCustomFieldValue } from '../validators/is-valid-custom-field-value.validator';

/**
 * DTO for adding a custom attribute to a product.
 * The field_key is validated server-side against the SENSITIVE_FIELDS blocklist.
 */
export class CreateCustomAttributeDto {
  @ApiProperty({ description: 'Unique key for this field on the product', example: 'nutrition_facts' })
  @IsString()
  @IsNotEmpty()
  field_key: string;

  @ApiProperty({ description: 'Human-readable label', example: 'Nutrition Facts' })
  @IsString()
  @IsNotEmpty()
  label: string;

  @ApiProperty({ description: 'Data type (TEXT, RICH_TEXT, NUMBER, BOOLEAN, URL, KEY_VALUE_LIST, etc.)', enum: FieldDataType, example: FieldDataType.KEY_VALUE_LIST })
  @IsEnum(FieldDataType, { message: 'সঠিক Data Type সিলেক্ট করুন' })
  @IsNotEmpty()
  data_type: FieldDataType;

  @ApiPropertyOptional({ description: 'Field value (text or JSON-stringified for complex types)', example: '{"calories": "200", "protein": "5g"}' })
  @IsOptional()
  @IsString()
  @IsValidCustomFieldValue()
  value?: string;
}
