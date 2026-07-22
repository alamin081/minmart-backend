import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';

/**
 * Composed decorator that documents a successful response wrapped
 * in the global ResponseInterceptor envelope:
 *   { success: boolean, message: string, data: T | T[], meta?: {...} }
 *
 * @param model  The DTO / entity class for the `data` field
 * @param options.isArray   If true, `data` is T[]
 * @param options.paginated If true, adds `meta: { total, page, limit, totalPages }`
 * @param options.status    HTTP status code (default 200)
 */
export function ApiSuccessResponse(
  model: Type<any>,
  options?: { isArray?: boolean; paginated?: boolean; status?: number },
) {
  const isArray = options?.isArray ?? false;
  const paginated = options?.paginated ?? false;
  const status = options?.status ?? 200;

  const dataSchema = isArray
    ? { type: 'array', items: { $ref: getSchemaPath(model) } }
    : { $ref: getSchemaPath(model) };

  const properties: Record<string, any> = {
    success: { type: 'boolean', example: true },
    message: { type: 'string', example: 'Request successful' },
    data: dataSchema,
  };

  if (paginated) {
    properties.meta = {
      type: 'object',
      properties: {
        total: { type: 'number', example: 100 },
        page: { type: 'number', example: 1 },
        limit: { type: 'number', example: 20 },
        totalPages: { type: 'number', example: 5 },
      },
    };
  }

  return applyDecorators(
    ApiExtraModels(model),
    ApiResponse({
      status,
      description: 'Successful response',
      schema: {
        type: 'object',
        properties,
      },
    }),
  );
}
