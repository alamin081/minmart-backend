import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { Product } from '../products/entities/product.entity';
import { ProductVariant } from '../products/entities/product-variant.entity';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(
    @InjectRepository(Cart)
    private readonly cartRepo: Repository<Cart>,
    @InjectRepository(CartItem)
    private readonly cartItemRepo: Repository<CartItem>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(ProductVariant)
    private readonly variantRepo: Repository<ProductVariant>,
  ) {}

  /**
   * Get or create cart for user.
   * Filters out items whose product has been soft-deleted (product relation loads as null).
   */
  async getCart(userId: number): Promise<Cart> {
    let cart = await this.cartRepo.findOne({
      where: { user: { id: userId } },
      relations: [
        'items',
        'items.product',
        'items.product.images',
        'items.variant',
      ],
    });

    if (!cart) {
      cart = this.cartRepo.create({ user: { id: userId } as any, items: [] });
      cart = await this.cartRepo.save(cart);
    }

    // Guard: filter out items where product is null (soft-deleted product)
    if (cart.items && cart.items.length > 0) {
      const staleItems = cart.items.filter(
        (item) => item.product === null || item.product === undefined,
      );
      const validItems = cart.items.filter(
        (item) => item.product !== null && item.product !== undefined,
      );

      // Async cleanup: remove stale items from DB so they don't pile up
      if (staleItems.length > 0) {
        this.logger.warn(
          `Cleaning up ${staleItems.length} cart item(s) with null product for user ${userId}`,
        );
        this.cartItemRepo.remove(staleItems).catch((err) => {
          this.logger.error(`Failed to cleanup stale cart items: ${err.message}`);
        });
      }

      cart.items = validItems;
    }

    return cart;
  }

  /**
   * Add item to cart (or increment quantity if same variant already exists)
   * Price is ALWAYS sourced from the variant — never from product.
   */
  async addItem(userId: number, dto: AddCartItemDto): Promise<Cart> {
    const cart = await this.getCart(userId);

    // Validate product exists
    const product = await this.productRepo.findOne({ where: { id: dto.product_id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Validate variant exists and belongs to the product
    const variant = await this.variantRepo.findOne({
      where: { id: dto.variant_id, product: { id: dto.product_id } },
    });
    if (!variant) {
      throw new NotFoundException(
        `Variant ${dto.variant_id} not found for product ${dto.product_id}`,
      );
    }

    // Deduplicate by variant_id (not product_id)
    // "Rice 1KG" and "Rice 5KG" are separate cart items
    const existingItem = cart.items.find(
      (item) => item.variant?.id === dto.variant_id,
    );

    if (existingItem) {
      existingItem.quantity += dto.quantity || 1;
      // Refresh price from variant (in case it changed)
      existingItem.unit_price = Number(variant.price);
      await this.cartItemRepo.save(existingItem);
    } else {
      const newItem = this.cartItemRepo.create({
        cart,
        product,
        variant,
        quantity: dto.quantity || 1,
        unit_price: Number(variant.price),
      });
      await this.cartItemRepo.save(newItem);
    }

    return this.getCart(userId);
  }

  /**
   * Update cart item quantity
   */
  async updateItem(userId: number, itemId: number, dto: UpdateCartItemDto): Promise<Cart> {
    const cart = await this.getCart(userId);
    const item = cart.items.find((i) => i.id === itemId);

    if (!item) {
      throw new NotFoundException('Cart item not found');
    }

    item.quantity = dto.quantity;
    await this.cartItemRepo.save(item);

    return this.getCart(userId);
  }

  /**
   * Remove item from cart
   */
  async removeItem(userId: number, itemId: number): Promise<Cart> {
    const cart = await this.getCart(userId);
    const item = cart.items.find((i) => i.id === itemId);

    if (!item) {
      throw new NotFoundException('Cart item not found');
    }

    await this.cartItemRepo.remove(item);
    return this.getCart(userId);
  }

  /**
   * Clear entire cart
   */
  async clearCart(userId: number): Promise<void> {
    const cart = await this.getCart(userId);
    if (cart.items.length > 0) {
      await this.cartItemRepo.remove(cart.items);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // EVENT LISTENERS — Proactive cleanup on product deletion
  // ═══════════════════════════════════════════════════════════════

  /**
   * When a product is soft-deleted, proactively remove all cart_items
   * referencing it. This prevents stale items from accumulating and
   * avoids null-product crashes when users load their carts.
   */
  @OnEvent('product.deleted')
  async handleProductDeleted(payload: { productId: number }): Promise<void> {
    try {
      const result = await this.cartItemRepo
        .createQueryBuilder()
        .delete()
        .where('product_id = :productId', { productId: payload.productId })
        .execute();

      if (result.affected && result.affected > 0) {
        this.logger.warn(
          `Removed ${result.affected} cart item(s) for deleted product ${payload.productId}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Failed to cleanup cart items for product ${payload.productId}: ${err.message}`,
      );
    }
  }
}
