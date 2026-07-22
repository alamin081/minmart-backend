import { Controller, Get, Post, Delete, Body, Param, ParseIntPipe, Request } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiBody } from '@nestjs/swagger';
import { WishlistsService } from './wishlists.service';
import { ApiStandardErrors } from '../common/swagger';

@ApiTags('Wishlists')
@ApiBearerAuth('access-token')
@Controller('wishlists')
export class WishlistsController {
  constructor(private readonly service: WishlistsService) {}

  @Get()
  @ApiOperation({ summary: 'Get current user\'s wishlist' })
  @ApiStandardErrors()
  getWishlist(@Request() req: any) { return this.service.getWishlist(req.user.sub); }

  @Post()
  @ApiOperation({ summary: 'Add a product to wishlist' })
  @ApiBody({ schema: { type: 'object', properties: { product_id: { type: 'number', example: 1 }, variant_id: { type: 'number', example: 5 } }, required: ['product_id'] } })
  @ApiStandardErrors()
  addItem(@Request() req: any, @Body() dto: { product_id: number; variant_id?: number }) {
    return this.service.addItem(req.user.sub, dto.product_id, dto.variant_id);
  }

  @Delete(':productId')
  @ApiOperation({ summary: 'Remove a product from wishlist' })
  @ApiParam({ name: 'productId', description: 'Product ID', example: 1 })
  @ApiStandardErrors()
  removeItem(@Param('productId', ParseIntPipe) productId: number, @Request() req: any) {
    return this.service.removeItem(req.user.sub, productId);
  }
}
