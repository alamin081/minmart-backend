import { Controller, Get, Post, Delete, Body, Param, ParseIntPipe, Request } from '@nestjs/common';
import { WishlistsService } from './wishlists.service';

@Controller('wishlists')
export class WishlistsController {
  constructor(private readonly service: WishlistsService) {}

  @Get()
  getWishlist(@Request() req: any) { return this.service.getWishlist(req.user.sub); }

  @Post()
  addItem(@Request() req: any, @Body() dto: { product_id: number; variant_id?: number }) {
    return this.service.addItem(req.user.sub, dto.product_id, dto.variant_id);
  }

  @Delete(':productId')
  removeItem(@Param('productId', ParseIntPipe) productId: number, @Request() req: any) {
    return this.service.removeItem(req.user.sub, productId);
  }
}
