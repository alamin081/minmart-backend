import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import {
  REQUEST_ID_HEADER,
  chooseRequestId,
  runWithRequestContext,
  safeCfRay,
} from '../request-context/request-context';

/**
 * B7b-2: gives every request its correlation id (see request-context.ts)
 * and answers it in X-Request-Id. Registered before RequestLoggerMiddleware
 * so the access-log line carries the same id.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = chooseRequestId(req.get(REQUEST_ID_HEADER));
    res.setHeader(REQUEST_ID_HEADER, requestId);
    runWithRequestContext({ requestId, cfRay: safeCfRay(req.get('cf-ray')) }, () => next());
  }
}
