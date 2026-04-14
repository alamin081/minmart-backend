# Phase 15: Final Production Hardening — MinMart Backend

Complete production hardening of the NestJS e-commerce backend across 10 areas: security, transactions, code cleanup, database optimization, events, WebSocket reliability, error handling, and final API documentation.

---

## User Review Required

> [!IMPORTANT]
> **SSLCommerz Integration**: The payment service has a TODO for the actual SSLCommerz API call (line 106 of `payments.service.ts`). The current code only handles sandbox mode. I will implement the full SSLCommerz integration using `sslcommerz-lts` (already in package.json).

> [!IMPORTANT]
> **Helmet Package**: Helmet is not installed. I will add it via `npm install helmet`.

> [!WARNING]
> **ThrottlerGuard Missing**: `ThrottlerModule` is imported but `ThrottlerGuard` is NOT registered as a global guard. Rate limiting is effectively **disabled**. I will add it as a global APP_GUARD.

> [!WARNING]
> **Broken `resetPassword` Method**: `authentication.service.ts` line 196-207 has a broken `resetPassword()` method that always throws. I will fix it to accept `email`, `token`, and `new_password` from the DTO.

---

## Proposed Changes

### 1. Security Hardening

#### [MODIFY] [main.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/main.ts)
- Add `helmet()` middleware for security headers
- Already has: `ValidationPipe` with `whitelist` + `forbidNonWhitelisted` ✅

#### [MODIFY] [app.module.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/app.module.ts)
- Register `ThrottlerGuard` as a global `APP_GUARD` alongside `JwtAuthGuard`

#### Install `helmet` package:
```bash
npm install helmet
npm install -D @types/helmet
```

---

### 2. Code Audit & Cleanup

#### [MODIFY] [inventory.controller.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/inventory/inventory.controller.ts)
- Remove commented-out old controller code (lines 1-4)
- Add proper `@UseGuards(RolesGuard)` and `@Roles(Role.ADMIN, Role.MANAGER)` access control
- Remove emoji comments (1️⃣, 2️⃣, 3️⃣)

#### [MODIFY] [payments.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/payments/payments.service.ts)
- Remove TODO comment; implement actual SSLCommerz API call for production mode
- Clean up unused variable (`val_id`, `gatewayStatus`) in `handleSuccess`

#### [MODIFY] [authentication.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/authentication/authentication.service.ts)
- Fix broken `resetPassword()` method (currently always throws)
- Merge with `resetPasswordWithEmail()` into a single working method

#### [MODIFY] [users.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/users/users.service.ts)
- Remove unused `ILike` import from typeorm

---

### 3. Database Optimization — Entity Indexes

All required indexes are **already present** ✅:
- `users.email` — ✅ `@Index()` on line 23
- `users.phone` — ✅ `@Index()` on line 27
- `products.name` — ✅ `@Index()` on line 22
- `products.category` (ManyToOne) — ✅ `@Index()` on line 38
- `products.status` — ✅ `@Index()` on line 47
- `orders.status` — ✅ `@Index()` on line 32
- `orders.user_id` — ✅ `@Index()` on line 27
- `orders.order_number` — ✅ `@Index({ unique: true })` on line 23
- `inventory.product_id` — ✅ `@Index()` on line 17
- `payments.transaction_id` — ✅ `@Index()` on line 22
- `notifications.user_id` — ✅ `@Index()` on line 17
- `coupons.code` — ✅ `@Index({ unique: true })` on line 15

#### Additional indexes to add:

#### [MODIFY] [delivery.entity.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/delivery/entities/delivery.entity.ts)
- Add `@Index()` on `order` relation (order_id FK) and `agent` relation (agent_id FK)
- Add `@Index()` on `status` column

#### [MODIFY] [tracking-log.entity.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/tracking/entities/tracking-log.entity.ts)
- Add `@Index()` on `delivery` relation (delivery_id FK)

#### [MODIFY] [review.entity.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/reviews/entities/review.entity.ts)
- Add `@Index()` on `product` relation for query performance

#### [MODIFY] [order-item.entity.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/orders/entities/order-item.entity.ts)
- Add `@Index()` on `order` and `product` relations

---

### 4. Transaction Safety (CRITICAL)

#### [MODIFY] [orders.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/orders/orders.service.ts)
- Wrap `create()` in a TypeORM `QueryRunner` transaction (reserve stock + create order + save items)
- Wrap `cancel()` in a transaction (update order status + release stock)
- If stock reservation fails after partial success, roll back all reservations
- Inject `DataSource` for QueryRunner

#### [MODIFY] [payments.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/payments/payments.service.ts)
- Wrap `handleSuccess()` in a transaction (update payment + update order status)
- Inject `DataSource` for QueryRunner

---

### 5. Event System Finalization

Events are **already well-implemented** in the `NotificationsService`. All event handlers:
- ✅ Are async and non-blocking (event emitter fires and forgets)
- ✅ Are logged to console

Minor improvement:

#### [MODIFY] [notifications.service.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/notifications/notifications.service.ts)
- Add try/catch around all event handlers so a handler failure doesn't crash the process
- Enhance `payment.success` handler to create a notification for the order's user
- Enhance `order.status_changed` handler to create a notification for the order's user

---

### 6. WebSocket Reliability

#### [MODIFY] [tracking.gateway.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/tracking/tracking.gateway.ts)
- Add JWT-based authentication in `handleConnection()` — verify token from handshake headers
- Validate delivery agent identity before accepting `update_location` events
- Store agent socket mappings for disconnect/reconnect handling
- Add proper error handling for invalid payloads

---

### 7. Error Handling Standardization

#### [MODIFY] [http-exception.filter.ts](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/src/common/filters/http-exception.filter.ts)
- Add `errorCode` field to the error response for machine-readable error identification
- Current implementation already handles all cases well. Minor enhancement only.

Already verified:
- ✅ No `throw new Error()` found anywhere in the codebase
- ✅ All services use NestJS HttpException subclasses
- ✅ `GlobalExceptionFilter` with `@Catch()` catches everything
- ✅ Standard response format `{ success, message, data }`

---

### 8. Final API Documentation

#### [NEW] [ecommerce-backend-api-v1.txt](file:///c:/Users/md_alamin/Desktop/DEV/min_mart/minmart-backend/ecommerce-backend-api-v1.txt)
Complete production API documentation including:
- Base info, auth method, role system
- Module-wise API list with endpoints, methods, roles, request/response examples
- Business flows (Order, Payment, Stock, Delivery)
- WebSocket tracking documentation

---

### 9. Final System Health Check

- Run `npm run build` and ensure 0 errors
- Verify all modules properly imported in AppModule ✅ (already verified all 17 modules)

---

## Verification Plan

### Automated Tests
```bash
npm run build
```
Build must succeed with 0 TypeScript errors.

### Manual Verification
- Verify the application starts successfully with `npm run start:dev`
- Confirm no runtime crashes
- Review generated API documentation for completeness

---

## Summary of Issues Found

| # | Issue | Severity | Action |
|---|-------|----------|--------|
| 1 | No `helmet` security headers | High | Install + add to main.ts |
| 2 | `ThrottlerGuard` not global | High | Register as APP_GUARD |
| 3 | No DB transactions on order create/cancel/payment | Critical | Add QueryRunner transactions |
| 4 | `resetPassword()` always throws | High | Fix implementation |
| 5 | No WebSocket auth | High | Add JWT verification in gateway |
| 6 | Dead code in inventory controller | Low | Remove commented code |
| 7 | TODO comment in payments | Low | Implement SSLCommerz + remove |
| 8 | Missing indexes on delivery/tracking/review entities | Medium | Add @Index() decorators |
| 9 | Unused import (`ILike`) in users service | Low | Remove |
| 10 | Event handlers lack try/catch | Medium | Add error boundaries |
| 11 | No API documentation file | Required | Generate full doc |
