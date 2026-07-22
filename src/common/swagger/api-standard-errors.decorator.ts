import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';

/**
 * Error envelope shape matching GlobalExceptionFilter output.
 */
const errorSchema = (message: string) => ({
  type: 'object' as const,
  properties: {
    success: { type: 'boolean', example: false },
    message: { type: 'string', example: message },
    errorCode: { type: 'string', example: '400' },
    data: { type: 'object', nullable: true, example: null },
    errors: {
      type: 'array',
      items: { type: 'string' },
      example: ['Validation failed'],
      nullable: true,
    },
    timestamp: { type: 'string', example: '2026-01-15T10:30:00.000Z' },
    path: { type: 'string', example: '/api/v1/resource' },
  },
});

/**
 * Composed decorator bundling standard error responses (400, 401, 403, 404, 500)
 * using the GlobalExceptionFilter envelope shape.
 * Apply to every documented endpoint instead of hand-writing each status code.
 */
export function ApiStandardErrors() {
  return applyDecorators(
    ApiResponse({
      status: 400,
      description: 'Bad Request — validation failed or malformed input',
      schema: errorSchema('Validation failed'),
    }),
    ApiResponse({
      status: 401,
      description: 'Unauthorized — missing or invalid JWT token',
      schema: errorSchema('Authentication token is required'),
    }),
    ApiResponse({
      status: 403,
      description: 'Forbidden — insufficient role or permissions',
      schema: errorSchema('You do not have permission to perform this action'),
    }),
    ApiResponse({
      status: 404,
      description: 'Not Found — resource does not exist',
      schema: errorSchema('Resource not found'),
    }),
    ApiResponse({
      status: 500,
      description: 'Internal Server Error',
      schema: errorSchema('Internal server error'),
    }),
  );
}
