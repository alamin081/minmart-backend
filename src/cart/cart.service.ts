import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { Product } from '../products/entities/product.entity';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';

@Injectable()
export class CartService {
  constructor(
    @InjectRepository(Cart)
    private readonly cartRepo: Repository<Cart>,
    @InjectRepository(CartItem)
    private readonly cartItemRepo: Repository<CartItem>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
  ) {}

  /**
   * Get or create cart for user
   */
  async getCart(userId: number): Promise<Cart> {
    let cart = await this.cartRepo.findOne({
      where: { user: { id: userId } },
      relations: ['items', 'items.product', 'items.product.images'],
    });

    if (!cart) {
      cart = this.cartRepo.create({ user: { id: userId } as any, items: [] });
      cart = await this.cartRepo.save(cart);
    }

    return cart;
  }

  /**
   * Add item to cart (or increment quantity if already exists)
   */
  async addItem(userId: number, dto: AddCartItemDto): Promise<Cart> {
    const cart = await this.getCart(userId);

    const product = await this.productRepo.findOne({ where: { id: dto.product_id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Check if product already in cart
    const existingItem = cart.items.find(
      (item) => item.product.id === dto.product_id,
    );

    if (existingItem) {
      existingItem.quantity += dto.quantity || 1;
      await this.cartItemRepo.save(existingItem);
    } else {
      const newItem = this.cartItemRepo.create({
        cart,
        product,
        quantity: dto.quantity || 1,
        unit_price: Number(product.discount_price || product.price || 0),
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
}
