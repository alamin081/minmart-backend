import {
  IsString,
  IsOptional,
  IsBoolean,
  IsIn,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateStorageConfigDto {
  @ApiProperty({
    description: 'Storage provider type',
    enum: ['S3', 'MINIO', 'R2', 'SPACES', 'DATABASE'],
    example: 'MINIO',
  })
  @IsString()
  @IsIn(['S3', 'MINIO', 'R2', 'SPACES', 'DATABASE'])
  provider: string;

  @ApiPropertyOptional({
    description: 'S3-compatible endpoint URL',
    example: 'http://localhost:9000',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  endpoint?: string;

  @ApiPropertyOptional({
    description: 'AWS region or equivalent',
    example: 'us-east-1',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  region?: string;

  @ApiPropertyOptional({
    description: 'Bucket name',
    example: 'minmart-assets',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  bucket?: string;

  @ApiPropertyOptional({
    description: 'Access key (will be encrypted at rest)',
    example: 'minioadmin',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  access_key?: string;

  @ApiPropertyOptional({
    description: 'Secret key (will be encrypted at rest)',
    example: 'minioadmin',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  secret_key?: string;

  @ApiPropertyOptional({
    description: 'Use path-style addressing (required for MinIO)',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  force_path_style?: boolean;
}
