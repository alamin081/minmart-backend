import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { Wishlist } from './entities/wishlist.entity';
import { WishlistItem } from './entities/wishlist-item.entity';

@Injectable()
export class WishlistsService {
  private readonly logger = new Logger(WishlistsService.name);

  constructor(
    @InjectRepository(Wishlist) private readonly wishlistRepo: Repository<Wishlist>,
    @InjectRepository(WishlistItem) private readonly itemRepo: Repository<WishlistItem>,
  ) {}

  /**
   * Get or create wishlist for user.
   * Filters out items whose product has been soft-deleted (product relation loads as null).
   */
  private async getOrCreateWishlist(userId: number): Promise<Wishlist> {
    let wishlist = await this.wishlistRepo.findOne({ where: { user: { id: userId } }, relations: ['items', 'items.product', 'items.product.images'] });
    if (!wishlist) {
      wishlist = await this.wishlistRepo.save(this.wishlistRepo.create({ user: { id: userId } as any }));
      wishlist.items = [];
    }

    // Guard: filter out items where product is null (soft-deleted product)
    if (wishlist.items && wishlist.items.length > 0) {
      const staleItems = wishlist.items.filter(
        (item) => item.product === null || item.product === undefined,
      );
      const validItems = wishlist.items.filter(
        (item) => item.product !== null && item.product !== undefined,
      );

      // Async cleanup: remove stale items from DB
      if (staleItems.length > 0) {
        this.logger.warn(
          `Cleaning up ${staleItems.length} wishlist item(s) with null product for user ${userId}`,
        );
        this.itemRepo.remove(staleItems).catch((err) => {
          this.logger.error(`Failed to cleanup stale wishlist items: ${err.message}`);
        });
      }

      wishlist.items = validItems;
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

  // ═══════════════════════════════════════════════════════════════
  // EVENT LISTENERS — Proactive cleanup on product deletion
  // ═══════════════════════════════════════════════════════════════

  /**
   * When a product is soft-deleted, proactively remove all wishlist_items
   * referencing it. This prevents stale items from accumulating and
   * avoids null-product crashes when users load their wishlists.
   */
  @OnEvent('product.deleted')
  async handleProductDeleted(payload: { productId: number }): Promise<void> {
    try {
      const result = await this.itemRepo
        .createQueryBuilder()
        .delete()
        .where('product_id = :productId', { productId: payload.productId })
        .execute();

      if (result.affected && result.affected > 0) {
        this.logger.warn(
          `Removed ${result.affected} wishlist item(s) for deleted product ${payload.productId}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Failed to cleanup wishlist items for product ${payload.productId}: ${err.message}`,
      );
    }
  }
}
