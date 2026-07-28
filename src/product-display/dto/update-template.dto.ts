import { PartialType } from '@nestjs/mapped-types';
import { CreateTemplateDto } from './create-template.dto';

/**
 * DTO for updating an existing product type template.
 * All fields are optional (partial update).
 */
export class UpdateTemplateDto extends PartialType(CreateTemplateDto) {}
