/**
 * ============================================================
 * B7b-1 — sanitize rich text on EVERY write, whichever path
 * ============================================================
 *
 * Sanitizing inside one service method would leave every other writer
 * (another service, a future bulk endpoint, repository.update(),
 * a query-builder update) unprotected. This TypeORM subscriber runs
 * before every ORM insert and update of the four tables whose values
 * the storefront renders as HTML, and sanitizes them there:
 *
 *   products                   description, ingredients, usage_instruction, disclaimer
 *   product_custom_attributes  value — when data_type is RICH_TEXT, the
 *                              field_key is rendered as rich text, or the
 *                              type is not part of a partial update
 *   product_display_configs    layout_config.sections[].content
 *   product_type_templates     layout_config.sections[].content
 *
 * It sees entity saves (save/insert, with the entity) and query-builder
 * or repository.update() writes (with the values being set). Raw SQL
 * bypasses it — none writes these columns today, and the B7b-1 report
 * records that as the rule to keep.
 */

import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntitySubscriberInterface, InsertEvent, ObjectLiteral, UpdateEvent } from 'typeorm';
import {
  PRODUCT_RICH_TEXT_COLUMNS,
  RICH_TEXT_FIELD_KEYS,
  sanitizeLayoutConfig,
  sanitizeRichText,
} from './rich-text.sanitizer';

export const RICH_TEXT_TABLES = [
  'products',
  'product_custom_attributes',
  'product_display_configs',
  'product_type_templates',
] as const;

/** Sanitize the rich-text values of one row (or partial update set) of `table`, in place. */
export function sanitizeRow(table: string, row: ObjectLiteral | undefined | null): void {
  if (!row || typeof row !== 'object') return;
  switch (table) {
    case 'products':
      for (const col of PRODUCT_RICH_TEXT_COLUMNS) {
        if (col in row) row[col] = sanitizeRichText(row[col]);
      }
      return;
    case 'product_custom_attributes': {
      if (!('value' in row)) return;
      const typeKnown = 'data_type' in row || 'field_key' in row;
      const rich =
        !typeKnown || row.data_type === 'RICH_TEXT' || RICH_TEXT_FIELD_KEYS.has(String(row.field_key ?? ''));
      if (rich) row.value = sanitizeRichText(row.value);
      return;
    }
    case 'product_display_configs':
    case 'product_type_templates':
      if ('layout_config' in row) sanitizeLayoutConfig(row.layout_config);
      return;
  }
}

@Injectable()
export class RichTextSubscriber implements EntitySubscriberInterface {
  private readonly logger = new Logger('RichTextSubscriber');

  constructor(dataSource: DataSource) {
    if (!dataSource.subscribers.some((s) => s instanceof RichTextSubscriber)) {
      dataSource.subscribers.push(this);
      this.logger.log(`Rich-text sanitization active for ${RICH_TEXT_TABLES.join(', ')}`);
    }
  }

  beforeInsert(event: InsertEvent<ObjectLiteral>): void {
    sanitizeRow(event.metadata.tableName, event.entity);
  }

  beforeUpdate(event: UpdateEvent<ObjectLiteral>): void {
    sanitizeRow(event.metadata.tableName, event.entity as ObjectLiteral | undefined);
  }
}
