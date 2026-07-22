import { PartialType } from '@nestjs/swagger';
import { CreatePromoBannerDto } from './create-promo-banner.dto';

/**
 * DTO for updating a promo banner.
 * All fields optional — inherits cross-field @ValidateIf rules from CreatePromoBannerDto.
 */
export class UpdatePromoBannerDto extends PartialType(CreatePromoBannerDto) {}
