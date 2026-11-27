import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  OneToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { OrderItem } from './order-item.entity';
import { OrderStatusHistory } from './order-status-history.entity';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { Payment } from '../../payments/entities/payment.entity';

@Entity('orders')
@Index('UQ_orders_user_idempotency_key', ['user', 'idempotency_key'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
export class Order {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 50, unique: true })
  order_number: string;

  @Index()
  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Index()
  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.PENDING })
  status: OrderStatus;

  // Financial
  @Column('decimal', { precision: 12, scale: 2, default: 0 })
  total_amount: number;

  @Column('decimal', { precision: 12, scale: 2, default: 0 })
  discount_amount: number;

  @Column('decimal', { precision: 12, scale: 2, default: 0 })
  delivery_charge: number;

  @Column('decimal', { precision: 12, scale: 2, default: 0 })
  final_amount: number;

  // Shipping
  @Column({ type: 'varchar', length: 500 })
  shipping_address: string;

  @Column({ type: 'varchar', length: 20 })
  shipping_phone: string;

  @Column({ type: 'varchar', length: 150, nullable: true })
  shipping_email: string;

  // Payment
  @Column({ type: 'varchar', length: 50, default: 'COD' })
  payment_method: string;

  // Coupon
  @Column({ type: 'varchar', length: 50, nullable: true })
  coupon_code: string;

  // Idempotency key (PostgreSQL durable backstop paired with migration 1725600000000)
  @Column({ type: 'varchar', length: 128, nullable: true })
  idempotency_key: string | null;

  // Notes
  @Column({ type: 'text', nullable: true })
  notes: string;

  @Column({ type: 'text', nullable: true })
  cancelled_reason: string;

  // Relations
  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true, eager: true })
  items: OrderItem[];

  @OneToMany(() => OrderStatusHistory, (history) => history.order, { cascade: true })
  status_history: OrderStatusHistory[];

  /**
   * Inverse side of Payment.order — read-only from here.
   *
   * Payment owns the relation (@JoinColumn on payments.order_id), and the
   * database already enforces one payment per order via the UNIQUE
   * constraint REL_b2f7b823a21562eeca20e72b00. This side adds no column
   * and needs no migration; it exists so the orders list can LEFT JOIN
   * the payment in the same query instead of issuing one query per row.
   *
   * Undefined when no payment row exists — which is every COD order,
   * since order creation never writes a payments row.
   */
  @OneToOne(() => Payment, (payment) => payment.order)
  payment?: Payment;

  // Default sort column of the orders list. Index added in migration
  // 1725200000000-AddOrdersCreatedAtIndex; declared here so a dev
  // synchronize produces the same schema as the migration.
  @Index('IDX_orders_created_at')
  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
