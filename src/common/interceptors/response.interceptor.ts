import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  meta?: any;
}

@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, ApiResponse<T>> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiResponse<T>> {
    return next.handle().pipe(
      map((data: any) => {
        // If data already follows our format, pass through
        if (data && typeof data === 'object' && 'success' in data) {
          return data;
        }

        // Extract meta (pagination) if present
        const meta = data?.meta;
        const responseData = data?.meta ? data.data || data : data;

        return {
          success: true,
          message: data?.message || 'Request successful',
          data: responseData?.data !== undefined ? responseData.data : responseData,
          ...(meta && { meta }),
        };
      }),
    );
  }
}
