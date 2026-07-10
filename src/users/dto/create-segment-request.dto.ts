import { IsString, IsNotEmpty, IsOptional } from 'class-validator';

export class CreateSegmentRequestDto {
  @IsString()
  @IsNotEmpty()
  segment_type: string;

  @IsString()
  @IsOptional()
  document_url?: string;
}
