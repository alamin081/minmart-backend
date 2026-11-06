import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { currentRequestId } from '../request-context/request-context';
import { ErrorCode } from '../errors/error-codes';

/**
 * Shape of the object an HttpException carries when it is not a bare
 * string. Everything here originates in our own code, so it is safe to
 * return to the client.
 */
interface HttpExceptionBody {
  message?: string | string[];
  errors?: unknown;
  code?: unknown;
  details?: unknown;
}

/** Generic text used instead of an unhandled error's own message. */
const GENERIC_ERROR_MESSAGE = 'Internal server error';

/**
 * ============================================================
 * GlobalExceptionFilter
 * ============================================================
 *
 * Two kinds of error reach this filter, and they are treated very
 * differently:
 *
 *   HttpException — thrown deliberately by our own code. Its message
 *   was written for the caller, so it is returned as-is.
 *
 *   Anything else — an unhandled crash. Its message and stack describe
 *   our internals (file paths, SQL, constraint names, package
 *   versions), so outside development the client gets a generic
 *   message and nothing else. The real error still goes to the server
 *   log in full.
 *
 * GAP-02: this filter previously attached `exception.stack` to EVERY
 * error response, in every environment. The attack it enables is
 * reconnaissance — trigger a 500, read back the internal file layout
 * and the failing query, then aim at what that reveals. The audit's
 * attack scenario also lists "database query details", which arrive in
 * the error's *message*, not only its stack, so both are withheld.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  /**
   * Debug detail is attached only in development — never in test,
   * staging or production. Read per-request rather than cached at
   * construction so a test can exercise both branches.
   */
  private isDevelopment(): boolean {
    return process.env.NODE_ENV === 'development';
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string = GENERIC_ERROR_MESSAGE;
    let errors: unknown = null;
    let code: unknown = null;
    let details: unknown = null;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resp = exceptionResponse as HttpExceptionBody;
        const respMessage = resp.message ?? exception.message;
        errors = resp.errors ?? null;
        code = resp.code ?? null;
        details = resp.details ?? null;

        // class-validator hands us an array of messages.
        if (Array.isArray(respMessage)) {
          errors = respMessage;
          message = 'Validation failed';
        } else {
          message = respMessage;
        }
      }

      // AUTH-1 (E14): generic codes when the thrower set none. Every 429
      // (global throttler, login and refresh limits) is RATE_LIMITED; the
      // wait is in the Retry-After header set by whoever refused it.
      if (!code && status === HttpStatus.TOO_MANY_REQUESTS) code = ErrorCode.RATE_LIMITED;
      if (!code && message === 'Validation failed' && Array.isArray(errors)) code = ErrorCode.VALIDATION_FAILED;
    } else if (exception instanceof Error) {
      // Unhandled. Log everything, disclose nothing.
      this.logger.error(
        `Unhandled exception on ${request.method} ${request.url}: ${exception.message}`,
        exception.stack,
      );
      message = this.isDevelopment() ? exception.message : GENERIC_ERROR_MESSAGE;
    } else {
      // A non-Error was thrown (a string, an object, undefined).
      this.logger.error(
        `Unhandled non-Error exception on ${request.method} ${request.url}`,
        String(exception),
      );
    }

    const errorResponse = {
      success: false,
      message,
      errorCode: status.toString(),
      data: null,
      ...(errors ? { errors } : {}),
      ...(code ? { code } : {}),
      ...(details ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: request.url,
      // B7b-2: the correlation id — random, so it discloses nothing, and
      // it finds this request's log lines when a user reports an error.
      ...(currentRequestId() ? { requestId: currentRequestId() } : {}),
      // Development only. The key is absent entirely otherwise — not
      // null — so nothing downstream can come to depend on it.
      ...(this.isDevelopment() && exception instanceof Error
        ? { stack: exception.stack }
        : {}),
    };

    response.status(status).json(errorResponse);
  }
}
