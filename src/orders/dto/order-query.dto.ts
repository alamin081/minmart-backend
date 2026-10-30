import {
  IsOptional,
  IsEnum,
  IsIn,
  IsInt,
  IsString,
  MaxLength,
  Matches,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { PaymentStatus } from '../../common/enums/payment-status.enum';
import { CALENDAR_DATE_PATTERN } from '../../common/helpers/timezone.helper';

/**
 * Sentinel for "this order has no payments row at all".
 *
 * Distinct from PENDING: PENDING means an SSLCommerz session was opened
 * and has not completed, whereas NONE means no payment was ever
 * recorded — which is every COD order, since order creation does not
 * write a payments row. The two are never conflated.
 */
export const PAYMENT_STATUS_NONE = 'NONE';

/** Accepted values for the payment_status query filter. */
export const PAYMENT_STATUS_FILTERS = [
  ...Object.values(PaymentStatus),
  PAYMENT_STATUS_NONE,
] as const;

export type PaymentStatusFilter = (typeof PAYMENT_STATUS_FILTERS)[number];

/**
 * Query params for the admin order list.
 *
 * Must be a real class, not `PaginationQueryDto & { status?: OrderStatus }`.
 * An intersection type is erased to `Object` in the emitted
 * design:paramtypes metadata, so ValidationPipe skips the parameter
 * entirely — page/limit/sortOrder included.
 */
export class OrderQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Filter by order status', enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @ApiPropertyOptional({
    description:
      'Filter by payment status. NONE selects orders with no payments row (e.g. COD), which is not the same as PENDING.',
    enum: PAYMENT_STATUS_FILTERS,
  })
  @IsOptional()
  @IsIn(PAYMENT_STATUS_FILTERS as readonly string[])
  payment_status?: PaymentStatusFilter;

  @ApiPropertyOptional({
    description: 'Free-text search over order number, customer name, email and phone.',
    example: 'ORD-100',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;

  @ApiPropertyOptional({
    description:
      'Start of the range, inclusive. An Asia/Dhaka calendar date (YYYY-MM-DD); the server converts it to the matching UTC instant.',
    example: '2026-10-01',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: 'start_date must be a YYYY-MM-DD calendar date' })
  start_date?: string;

  @ApiPropertyOptional({
    description: 'End of the range, inclusive of the whole Asia/Dhaka day (YYYY-MM-DD).',
    example: '2026-10-24',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: 'end_date must be a YYYY-MM-DD calendar date' })
  end_date?: string;

  @ApiPropertyOptional({
    description:
      'Restrict the list to one customer. Admin-only, like the rest of this endpoint — it is how the customer detail page loads an order history, so no second endpoint is needed.',
    example: 7,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id?: number;
}
