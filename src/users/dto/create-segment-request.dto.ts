import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSegmentRequestDto {
  @ApiProperty({ description: 'Segment type (e.g., student, teacher, senior)', example: 'student' })
  @IsString()
  @IsNotEmpty()
  segment_type: string;

  @ApiPropertyOptional({ description: 'URL to verification document', example: 'https://example.com/student-id.jpg' })
  @IsString()
  @IsOptional()
  document_url?: string;
}
