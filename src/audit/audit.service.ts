import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { OnEvent } from '@nestjs/event-emitter';
import { AuditLog } from './entities/audit-log.entity';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly repo: Repository<AuditLog>,
    private readonly dataSource: DataSource,
  ) {}

  // ═══════════════════════════════════════════════════════════════
  // CORE: Log any system action (immutable insert)
  // ═══════════════════════════════════════════════════════════════

  async log(params: {
    userId?: number;
    action: string;
    entityType: string;
    entityId: number;
    oldValues?: Record<string, any>;
    newValues?: Record<string, any>;
    ipAddress?: string;
  }): Promise<void> {
    try {
      await this.repo.save(this.repo.create({
        user: params.userId ? { id: params.userId } as any : null,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId,
        old_values: params.oldValues,
        new_values: params.newValues,
        ip_address: params.ipAddress,
      }));
    } catch (err) {
      // Audit failures must NOT crash the main operation
      this.logger.error(`Audit log failed: ${err.message}`, err.stack);
    }
  }

  /**
   * Transaction-safe audit — logs within an existing transaction.
   * Used when audit MUST succeed atomically with the operation.
   */
  async logInTransaction(
    queryRunner: any,
    params: {
      userId?: number;
      action: string;
      entityType: string;
      entityId: number;
      oldValues?: Record<string, any>;
      newValues?: Record<string, any>;
      ipAddress?: string;
    },
  ): Promise<void> {
    const entry = queryRunner.manager.create(AuditLog, {
      user: params.userId ? { id: params.userId } as any : null,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId,
      old_values: params.oldValues,
      new_values: params.newValues,
      ip_address: params.ipAddress,
    });
    await queryRunner.manager.save(AuditLog, entry);
  }

  // ═══════════════════════════════════════════════════════════════
  // EVENT LISTENERS — Auto-log system events from other modules
  // ═══════════════════════════════════════════════════════════════

  @OnEvent('inventory.restocked')
  async onRestock(data: { variantId: number; warehouseId: number; quantity: number }) {
    await this.log({
      action: 'RESTOCK',
      entityType: 'inventory',
      entityId: data.variantId,
      newValues: { warehouseId: data.warehouseId, quantity: data.quantity },
    });
  }

  @OnEvent('inventory.low_stock')
  async onLowStock(data: { variantId: number; currentStock: number; threshold: number }) {
    await this.log({
      action: 'LOW_STOCK_ALERT',
      entityType: 'inventory',
      entityId: data.variantId,
      newValues: { currentStock: data.currentStock, threshold: data.threshold },
    });
  }

  @OnEvent('inventory.updated')
  async onInventoryUpdated(data: { variantId: number; action: string; quantity: number }) {
    await this.log({
      action: `STOCK_${data.action.toUpperCase()}`,
      entityType: 'inventory',
      entityId: data.variantId,
      newValues: { quantity: data.quantity },
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // QUERY — Read audit logs (immutable, no update/delete)
  // ═══════════════════════════════════════════════════════════════

  async findByEntity(entityType: string, entityId: number): Promise<AuditLog[]> {
    return this.repo.find({
      where: { entity_type: entityType, entity_id: entityId },
      relations: ['user'],
      order: { created_at: 'DESC' },
      take: 100,
    });
  }

  async findAll(filters: {
    page?: number;
    limit?: number;
    entityType?: string;
    action?: string;
    userId?: number;
  }): Promise<{ data: AuditLog[]; total: number; page: number; totalPages: number }> {
    const page = filters.page || 1;
    const limit = Math.min(filters.limit || 20, 100);

    const qb = this.repo.createQueryBuilder('audit')
      .leftJoinAndSelect('audit.user', 'user')
      .orderBy('audit.created_at', 'DESC');

    if (filters.entityType) {
      qb.andWhere('audit.entity_type = :entityType', { entityType: filters.entityType });
    }
    if (filters.action) {
      qb.andWhere('audit.action = :action', { action: filters.action });
    }
    if (filters.userId) {
      qb.andWhere('audit.user_id = :userId', { userId: filters.userId });
    }

    qb.skip((page - 1) * limit).take(limit);

    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, totalPages: Math.ceil(total / limit) };
  }

  async getEntityHistory(entityType: string, entityId: number): Promise<AuditLog[]> {
    return this.repo.find({
      where: { entity_type: entityType, entity_id: entityId },
      relations: ['user'],
      order: { created_at: 'ASC' },
    });
  }
}
