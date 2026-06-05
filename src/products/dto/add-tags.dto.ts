import { IsArray, IsString, ArrayMinSize, IsIn } from 'class-validator';
import { VALID_PRODUCT_TAGS } from '../../common/enums/product-tag.enum';

export class AddTagsDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @IsIn(VALID_PRODUCT_TAGS, { each: true, message: `Each tag must be one of: ${VALID_PRODUCT_TAGS.join(', ')}` })
  tags: string[];
}
