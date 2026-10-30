import { IsNumber, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { LATITUDE_MAX, LATITUDE_MIN, LONGITUDE_MAX, LONGITUDE_MIN } from '../coordinates';

/**
 * Body of POST /tracking/:deliveryId/update.
 *
 * Must be a real class: a plain `{ latitude: number }` type is erased
 * to Object in the emitted metadata, and ValidationPipe then validates
 * nothing.
 */
export class UpdateLocationDto {
  @ApiProperty({ example: 23.8103, minimum: LATITUDE_MIN, maximum: LATITUDE_MAX })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(LATITUDE_MIN)
  @Max(LATITUDE_MAX)
  latitude: number;

  @ApiProperty({ example: 90.4125, minimum: LONGITUDE_MIN, maximum: LONGITUDE_MAX })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(LONGITUDE_MIN)
  @Max(LONGITUDE_MAX)
  longitude: number;
}
