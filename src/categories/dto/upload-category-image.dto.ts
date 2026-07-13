import { IsEnum, IsNotEmpty } from 'class-validator';

export class UploadCategoryImageDto {
  @IsNotEmpty()
  @IsEnum(['icon', 'thumbnail', 'cover_banner', 'mobile_banner'], {
    message: 'imageType must be one of: icon, thumbnail, cover_banner, mobile_banner',
  })
  imageType: string;
}
