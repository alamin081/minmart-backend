import { IsEnum, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UploadCategoryImageDto {
  @ApiProperty({ description: 'Image type for the category', example: 'thumbnail', enum: ['icon', 'thumbnail', 'cover_banner', 'mobile_banner'] })
  @IsNotEmpty()
  @IsEnum(['icon', 'thumbnail', 'cover_banner', 'mobile_banner'], {
    message: 'imageType must be one of: icon, thumbnail, cover_banner, mobile_banner',
  })
  imageType: string;
}
