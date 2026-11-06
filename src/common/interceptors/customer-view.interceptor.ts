import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { isStaffRole } from '../helpers/ownership.helper';
import { stripStaffOnlyFields } from '../serialization/staff-only-fields';

/**
 * T0 (audit E5): removes STAFF_ONLY_FIELDS (cost_price) from every HTTP
 * response unless the caller is staff.
 *
 * Runs after the guards, so `request.user` is set for authenticated
 * routes and — since T0 — for public routes called with a valid access
 * token. Anonymous callers, customers and delivery agents get the
 * stripped view; SUPER_ADMIN / ADMIN / MANAGER get the response unchanged.
 */
@Injectable()
export class CustomerViewInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const role = context.switchToHttp().getRequest<{ user?: { role?: string } }>().user?.role;
    if (isStaffRole(role)) return next.handle();

    return next.handle().pipe(map((body) => stripStaffOnlyFields(body)));
  }
}
