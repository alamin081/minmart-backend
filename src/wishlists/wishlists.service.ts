import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Wishlist } from './entities/wishlist.entity';
import { WishlistItem } from './entities/wishlist-item.entity';

@Injectable()
export class WishlistsService {
  constructor(
    @InjectRepository(Wishlist) private readonly wishlistRepo: Repository<Wishlist>,
    @InjectRepository(WishlistItem) private readonly itemRepo: Repository<WishlistItem>,
  ) {}

  private async getOrCreateWishlist(userId: number): Promise<Wishlist> {
    let wishlist = await this.wishlistRepo.findOne({ where: { user: { id: userId } }, relations: ['items', 'items.product', 'items.product.images'] });
    if (!wishlist) {
      wishlist = await this.wishlistRepo.save(this.wishlistRepo.create({ user: { id: userId } as any }));
      wishlist.items = [];
    }
    return wishlist;
  }

  async getWishlist(userId: number): Promise<Wishlist> {
    return this.getOrCreateWishlist(userId);
  }

  async addItem(userId: number, productId: number, variantId?: number): Promise<Wishlist> {
    const wishlist = await this.getOrCreateWishlist(userId);
    const exists = await this.itemRepo.findOne({ where: { wishlist: { id: wishlist.id }, product: { id: productId } } });
    if (!exists) {
      await this.itemRepo.save(this.itemRepo.create({
        wishlist: { id: wishlist.id } as any,
        product: { id: productId } as any,
        variant: variantId ? { id: variantId } as any : null,
      }));
    }
    return this.getOrCreateWishlist(userId);
  }

  async removeItem(userId: number, productId: number): Promise<void> {
    const wishlist = await this.getOrCreateWishlist(userId);
    await this.itemRepo.delete({ wishlist: { id: wishlist.id } as any, product: { id: productId } as any });
  }
}
