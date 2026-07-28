import { IsArray, ValidateNested, IsString, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

class SectionOrderItem {
  @ApiProperty({ example: 'highlights' })
  @IsString()
  key: string;

  @ApiProperty({ example: 0 })
  @IsInt()
  order: number;
}

/**
 * DTO for reordering layout sections (drag-drop persistence).
 */
export class ReorderSectionsDto {
  @ApiProperty({ type: [SectionOrderItem] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SectionOrderItem)
  sections: SectionOrderItem[];
}
