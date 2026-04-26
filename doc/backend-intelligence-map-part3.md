# 🚀 MinMart Backend Intelligence Map — Part 3
## Modules: Coupons → Reviews → Search → Notifications → Admin → ProductImages → Email
## Database Schema → ERD → Event Map → Security → Final Summary

---

## ═══════════════════════════════════════════
## MODULE: COUPONS
## Controller: `CouponsController` → `@Controller('coupons')`
## ═══════════════════════════════════════════

### API 55: POST `/api/v1/coupons`
**Auth**: JWT | **Roles**: ADMIN

**Request Body (CreateCouponDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `code` | string | **YES** | `@MaxLength(50)`, auto-uppercased |
| `description` | string | No | |
| `discount_type` | string | **YES** | `@IsIn(['PERCENTAGE', 'FIXED'])` |
| `discount_value` | number | **YES** | `@Min(0)` |
| `min_order_amount` | number | No | `@Min(0)` |
| `max_discount_amount` | number | No | `@Min(0)` |
| `usage_limit` | number | No | `@Min(1)` |
| `per_user_limit` | number | No | `@Min(1)` |
| `valid_from` | string | **YES** | `@IsDateString` |
| `valid_until` | string | **YES** | `@IsDateString` |
| `is_active` | boolean | No | |

**Edge Cases:** Duplicate code → `BadRequestException`

### API 56: GET `/api/v1/coupons` — JWT | ADMIN, MANAGER
### API 57: PATCH `/api/v1/coupons/:id` — JWT | ADMIN

### API 58: POST `/api/v1/coupons/validate`
**Auth**: JWT | **Roles**: ANY AUTHENTICATED

**Request Body (ValidateCouponDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `code` | string | **YES** | |
| `order_amount` | number | **YES** | `@Min(0)` |

**Business Flow:**
1. Find coupon by code (uppercased, must be active) → `BadRequestException`
2. Check date validity (valid_from ≤ now ≤ valid_until) → expired check
3. Check global usage limit (used_count vs usage_limit)
4. Check minimum order amount
5. Check per-user usage limit (query `coupon_usages` for this user)
6. Calculate discount:
   - PERCENTAGE: `(order_amount × discount_value) / 100`, capped by `max_discount_amount`
   - FIXED: `discount_value`
   - Never exceeds order_amount
7. Return `{ valid, coupon_code, discount_type, discount_amount, final_amount }`

### API 59: DELETE `/api/v1/coupons/:id` — JWT | ADMIN (hard delete)

---

## ═══════════════════════════════════════════
## MODULE: REVIEWS
## Controller: `ReviewsController` → `@Controller('reviews')`
## ═══════════════════════════════════════════

### API 60: POST `/api/v1/reviews`
**Auth**: JWT

**Request Body (CreateReviewDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `product_id` | number | **YES** | |
| `rating` | number | **YES** | `@Min(1)`, `@Max(5)` |
| `comment` | string | No | |

**Business Flow:**
1. Check for existing review by same user for same product → `ConflictException` (one review per user per product)
2. Create review
3. **Recalculate product aggregate**: `AVG(rating)` + `COUNT(reviews)` → update `products.average_rating` + `products.total_reviews`

**DB Operations:** SELECT `reviews`; INSERT `reviews`; SELECT AVG/COUNT from `reviews`; UPDATE `products`

### API 61: GET `/api/v1/reviews/product/:productId` — PUBLIC
**Query:** `page`, `limit`
**Response:** Reviews with sanitized user info (id, full_name, avatar_url only)

### API 62: PATCH `/api/v1/reviews/:id` — JWT (own review only)
### API 63: DELETE `/api/v1/reviews/:id` — JWT (own review only)
### API 64: DELETE `/api/v1/reviews/:id/admin` — JWT | ADMIN (bypass ownership check)

All mutations trigger `updateProductRating()` to keep aggregates consistent.

---

## ═══════════════════════════════════════════
## MODULE: SEARCH
## Controller: `SearchController` → `@Controller('search')`
## ═══════════════════════════════════════════

### API 65: GET `/api/v1/search`
**Auth**: PUBLIC

**Query Params:** `q` (search query), `page`, `limit`

**Business Flow:**
1. If query empty → return empty results
2. Search products: ILIKE on `name`, `description`, `sku` (only ACTIVE)
   - Ordered by `average_rating DESC`, `total_reviews DESC`
3. Search categories: ILIKE on `name`, `description` (only active)
   - Limited to 10 results
4. Return `{ products: { data, meta }, categories: [...] }`

---

## ═══════════════════════════════════════════
## MODULE: NOTIFICATIONS
## Controller: `NotificationsController` → `@Controller('notifications')`
## ═══════════════════════════════════════════

### API 66: GET `/api/v1/notifications` — JWT
**Query:** `page`, `limit` — Returns user's notifications (newest first)

### API 67: GET `/api/v1/notifications/unread-count` — JWT
Returns unread notification count (number)

### API 68: PATCH `/api/v1/notifications/:id/read` — JWT
Marks single notification as read

### API 69: PATCH `/api/v1/notifications/read-all` — JWT
Marks ALL unread notifications as read for the user

---

## ═══════════════════════════════════════════
## MODULE: ADMIN ANALYTICS
## Controller: `AdminController` → `@Controller('admin/analytics')`
## CLASS-LEVEL GUARD: ADMIN ONLY
## ═══════════════════════════════════════════

### API 70: GET `/api/v1/admin/analytics/sales`
**Query:** `period` — `daily` | `weekly` | `monthly`
**Returns:** Daily revenue breakdown: `[{ date, total_orders, revenue }]`
**SQL:** DATE_TRUNC('day'), excludes cancelled orders

### API 71: GET `/api/v1/admin/analytics/revenue`
**Returns:**
```json
{
  "total_revenue": 125000,
  "pending_revenue": 45000,
  "total_orders": 350,
  "total_users": 1200,
  "total_products": 89
}
```

### API 72: GET `/api/v1/admin/analytics/orders`
**Returns:** `[{ status: "PENDING", count: 12 }, ...]`

### API 73: GET `/api/v1/admin/analytics/low-stock`
**Query:** `threshold` (default: 10)
**Returns:** Products where `stock - reserved_stock ≤ threshold`

### API 74: GET `/api/v1/admin/analytics/top-products`
**Query:** `limit` (default: 10)
**Returns:** `[{ product_id, product_name, total_sold, total_revenue }]`

---

## ═══════════════════════════════════════════
## MODULE: PRODUCT IMAGES
## Controller: `ProductImagesController` → `@Controller('product-images')`
## ═══════════════════════════════════════════

### API 75: POST `/api/v1/product-images/:productId`
**Auth**: JWT | **Content-Type**: `multipart/form-data`
**Field:** `file` (Multer file upload)

**Business Flow:**
1. Validate product exists
2. Validate file exists → `BadRequestException`
3. Storage strategy based on `IMAGE_STORAGE` env:
   - `CLOUD`: Upload to CDN, store URL
   - Default (DB): Store binary in `image_data` (bytea column)

### API 76: GET `/api/v1/product-images/:productId` — JWT
Returns all images for product

### API 77: DELETE `/api/v1/product-images/:id` — JWT
Deletes image record (+ cloud cleanup if URL exists)

---

## ═══════════════════════════════════════════
## MODULE: EMAIL (Service-only, no controller)
## ═══════════════════════════════════════════

**EmailService Methods:**
| Method | Trigger | Subject |
|--------|---------|---------|
| `sendWelcomeEmail(to, name)` | Signup | Welcome to MinMart |
| `sendPasswordResetEmail(to, name, url)` | Forgot password | Password Reset Request |
| `sendOrderConfirmationEmail(to, name, orderNum, total)` | Order confirmed | Order Confirmed |
| `sendPaymentSuccessEmail(to, name, orderNum, amount)` | Payment success | Payment Received |
| `sendDeliveryUpdateEmail(to, name, orderNum, status)` | Delivery status change | Order Update |
| `sendLoginNotice(to, name)` | Login (not currently wired) | New Login Detected |

---

# ═══════════════════════════════════════════════════════
# 🗄 SECTION 3: COMPLETE DATABASE SCHEMA
# ═══════════════════════════════════════════════════════

## Entity 1: `users`
| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| `id` | int | PK, auto | |
| `full_name` | varchar(100) | nullable | |
| `email` | varchar(150) | unique, nullable, INDEX | |
| `phone` | varchar(20) | unique, NOT NULL, INDEX | |
| `password` | varchar | NOT NULL, `select: false` | bcrypt hash |
| `role` | enum(Role) | default: USER, INDEX | 5 values |
| `status` | enum(AccountStatus) | default: ACTIVE, INDEX | 3 values |
| `address` | varchar(500) | nullable | |
| `gender` | varchar(20) | nullable | |
| `avatar_url` | varchar(500) | nullable | |
| `refresh_token` | varchar | nullable, `select: false` | hashed |
| `password_reset_token` | varchar | nullable, `select: false` | hashed |
| `password_reset_expires` | timestamp | nullable, `select: false` | |
| `created_at` | timestamp | auto | |
| `updated_at` | timestamp | auto | |
| `deleted_at` | timestamp | nullable | **SOFT DELETE** |

## Entity 2: `products`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK, auto |
| `name` | varchar(255) | NOT NULL, INDEX |
| `description` | text | nullable |
| `price` | decimal(10,2) | NOT NULL |
| `discount_price` | decimal(10,2) | nullable |
| `sku` | varchar(100) | unique, NOT NULL |
| `category_id` | int | FK → categories.id, nullable, INDEX |
| `weight` | decimal(8,2) | nullable |
| `status` | varchar(20) | default: 'ACTIVE', INDEX |
| `is_featured` | boolean | default: false |
| `average_rating` | decimal(3,2) | default: 0 |
| `total_reviews` | int | default: 0 |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |
| `deleted_at` | timestamp | nullable | **SOFT DELETE** |

**Relations:** `ManyToOne(Category)`, `OneToMany(ProductImage, cascade)`, `OneToMany(Inventory, cascade)`

## Entity 3: `categories`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `name` | varchar(100) | NOT NULL |
| `slug` | varchar(100) | unique |
| `description` | text | nullable |
| `image_url` | varchar(500) | nullable |
| `is_active` | boolean | default: true |
| `sort_order` | int | default: 0 |
| `parent_id` | int | FK → categories.id, nullable, `onDelete: SET NULL` |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

**Self-referencing tree:** `ManyToOne(Category)` parent, `OneToMany(Category)` children

## Entity 4: `inventory`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `product_id` | int | FK → products.id, INDEX, `onDelete: CASCADE` |
| `store_id` | int | default: 1 |
| `stock` | int | default: 0 |
| `reserved_stock` | int | default: 0 |
| `low_stock_threshold` | int | default: 10 |
| `status` | varchar(20) | default: 'IN_STOCK' |
| `version` | int | default: 0 |
| `updated_at` | timestamp | auto |

## Entity 5: `carts`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `user_id` | int | FK → users.id, `onDelete: CASCADE` |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

## Entity 6: `cart_items`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `cart_id` | int | FK → carts.id, `onDelete: CASCADE` |
| `product_id` | int | FK → products.id, `onDelete: CASCADE`, eager |
| `quantity` | int | default: 1 |
| `unit_price` | decimal(10,2) | |

## Entity 7: `orders`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `order_number` | varchar(50) | unique, INDEX |
| `user_id` | int | FK → users.id, `onDelete: SET NULL`, INDEX |
| `status` | enum(OrderStatus) | default: PENDING, INDEX |
| `total_amount` | decimal(12,2) | default: 0 |
| `discount_amount` | decimal(12,2) | default: 0 |
| `delivery_charge` | decimal(12,2) | default: 0 |
| `final_amount` | decimal(12,2) | default: 0 |
| `shipping_address` | varchar(500) | NOT NULL |
| `shipping_phone` | varchar(20) | NOT NULL |
| `shipping_email` | varchar(150) | nullable |
| `payment_method` | varchar(50) | default: 'COD' |
| `coupon_code` | varchar(50) | nullable |
| `notes` | text | nullable |
| `cancelled_reason` | text | nullable |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

**Relations:** `ManyToOne(User)`, `OneToMany(OrderItem, cascade, eager)`, `OneToMany(OrderStatusHistory, cascade)`

## Entity 8: `order_items`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `order_id` | int | FK → orders.id, `onDelete: CASCADE`, INDEX |
| `product_id` | int | FK → products.id, `onDelete: SET NULL`, INDEX, eager |
| `product_name` | varchar(255) | snapshot at order time |
| `quantity` | int | |
| `unit_price` | decimal(10,2) | |
| `total_price` | decimal(12,2) | |

## Entity 9: `order_status_history`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `order_id` | int | FK → orders.id, `onDelete: CASCADE` |
| `from_status` | enum(OrderStatus) | nullable |
| `to_status` | enum(OrderStatus) | NOT NULL |
| `changed_by` | int | FK → users.id, `onDelete: SET NULL` |
| `note` | text | nullable |
| `created_at` | timestamp | auto |

## Entity 10: `payments`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `order_id` | int | FK → orders.id, OneToOne, `onDelete: CASCADE` |
| `transaction_id` | varchar(100) | unique, INDEX |
| `amount` | decimal(12,2) | |
| `currency` | varchar(10) | default: 'BDT' |
| `status` | enum(PaymentStatus) | default: PENDING |
| `payment_method` | varchar(50) | nullable |
| `gateway_response` | jsonb | nullable |
| `gateway_url` | varchar(500) | nullable |
| `paid_at` | timestamp | nullable |
| `created_at` | timestamp | auto |

## Entity 11: `deliveries`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `order_id` | int | FK → orders.id, OneToOne, `onDelete: CASCADE`, INDEX |
| `agent_id` | int | FK → users.id, `onDelete: SET NULL`, INDEX |
| `status` | enum(DeliveryStatus) | default: ASSIGNED, INDEX |
| `assigned_at` | timestamp | nullable |
| `accepted_at` | timestamp | nullable |
| `picked_up_at` | timestamp | nullable |
| `delivered_at` | timestamp | nullable |
| `notes` | text | nullable |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

## Entity 12: `tracking_logs`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `delivery_id` | int | FK → deliveries.id, `onDelete: CASCADE`, INDEX |
| `latitude` | decimal(10,7) | |
| `longitude` | decimal(10,7) | |
| `timestamp` | timestamp | auto |

## Entity 13: `notifications`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `user_id` | int | FK → users.id, `onDelete: CASCADE`, INDEX |
| `type` | varchar(50) | order/payment/delivery/system |
| `title` | varchar(255) | |
| `message` | text | |
| `is_read` | boolean | default: false |
| `data` | jsonb | nullable |
| `created_at` | timestamp | auto |

## Entity 14: `coupons`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `code` | varchar(50) | unique, INDEX |
| `description` | varchar(255) | nullable |
| `discount_type` | varchar(20) | PERCENTAGE or FIXED |
| `discount_value` | decimal(10,2) | |
| `min_order_amount` | decimal(10,2) | default: 0 |
| `max_discount_amount` | decimal(10,2) | nullable |
| `usage_limit` | int | nullable |
| `used_count` | int | default: 0 |
| `per_user_limit` | int | default: 1 |
| `valid_from` | timestamp | |
| `valid_until` | timestamp | |
| `is_active` | boolean | default: true |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

## Entity 15: `coupon_usages`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `coupon_id` | int | FK → coupons.id, `onDelete: CASCADE` |
| `user_id` | int | FK → users.id, `onDelete: CASCADE` |
| `used_at` | timestamp | auto |

## Entity 16: `reviews`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `user_id` | int | FK → users.id, `onDelete: CASCADE` |
| `product_id` | int | FK → products.id, `onDelete: CASCADE`, INDEX |
| `rating` | int | 1-5 |
| `comment` | text | nullable |
| `created_at` | timestamp | auto |
| `updated_at` | timestamp | auto |

**Unique constraint:** `(user_id, product_id)` — one review per user per product

## Entity 17: `product_images`
| Column | Type | Constraints |
|--------|------|-------------|
| `id` | int | PK |
| `product_id` | int | FK → products.id, `onDelete: CASCADE` |
| `image_data` | bytea | nullable (DB storage) |
| `image_url` | varchar | nullable (cloud storage) |
| `mime_type` | varchar | NOT NULL |
| `created_at` | timestamp | auto |

---

# ═══════════════════════════════════════════════════════
# 🔗 SECTION 4: ERD RELATIONSHIP MAP
# ═══════════════════════════════════════════════════════

```
User ──OneToMany──→ Cart ──OneToMany──→ CartItem ──ManyToOne──→ Product
  │                                                              │
  ├──OneToMany──→ Order ──OneToMany──→ OrderItem ──ManyToOne─────┘
  │                 │
  │                 ├──OneToMany──→ OrderStatusHistory
  │                 ├──OneToOne───→ Payment
  │                 └──OneToOne───→ Delivery ──OneToMany──→ TrackingLog
  │
  ├──OneToMany──→ Notification
  ├──OneToMany──→ Review ──ManyToOne──→ Product
  └──OneToMany──→ CouponUsage ──ManyToOne──→ Coupon

Product ──ManyToOne──→ Category (self-referencing parent/children)
        ──OneToMany──→ ProductImage
        ──OneToMany──→ Inventory
```

**Cascade Rules:**
- Product deleted → CASCADE: images, inventory
- Order deleted → CASCADE: items, status_history
- User deleted → CASCADE: cart, notifications, reviews, coupon_usages
- User deleted → SET NULL: orders.user_id, deliveries.agent_id, order_status_history.changed_by

---

# ═══════════════════════════════════════════════════════
# 📡 SECTION 5: COMPLETE EVENT FLOW MAP
# ═══════════════════════════════════════════════════════

| # | Event Name | Emitter | Listener | Action |
|---|-----------|---------|----------|--------|
| 1 | `order.created` | OrdersService.create() | NotificationsService | Create notification for user |
| 2 | `order.status_changed` | OrdersService.updateStatus() | NotificationsService | Create notification for user |
| 3 | `order.cancelled` | OrdersService.cancel() | NotificationsService | (logged) |
| 4 | `payment.success` | PaymentsService.handleSuccess() | NotificationsService | Create notification for user |
| 5 | `delivery.assigned` | DeliveryService.assignAgent() | NotificationsService | Create notification for agent |
| 6 | `delivery.status_changed` | DeliveryService.pickup/deliver() | NotificationsService | (logged) |
| 7 | `inventory.low_stock` | InventoryService.reserveStock() | NotificationsService | Admin alert (logged) |
| 8 | `inventory.updated` | InventoryService.release/confirm() | NotificationsService | (logged) |

---

# ═══════════════════════════════════════════════════════
# 🔐 SECTION 6: SECURITY ANALYSIS
# ═══════════════════════════════════════════════════════

| API Group | Protected | Guard | Risk |
|-----------|-----------|-------|------|
| Auth (signup/login/refresh/forgot/reset) | PUBLIC | None | ✅ Correct — anti-enumeration on forgot-password |
| Auth (logout) | JWT | JwtAuthGuard | ✅ |
| Users (profile) | JWT | JwtAuthGuard | ✅ |
| Users (admin) | JWT + Role | JwtAuth + RolesGuard | ✅ SUPER_ADMIN protection |
| Products (read) | PUBLIC | None | ✅ |
| Products (write) | JWT + Role | ADMIN/MANAGER | ✅ |
| Categories (read) | PUBLIC | None | ✅ |
| Categories (write) | JWT + Role | ADMIN | ✅ |
| Inventory (all) | JWT + Role | ADMIN/MANAGER (class-level) | ✅ |
| Cart (all) | JWT | JwtAuthGuard | ✅ User-scoped |
| Orders (create/my/cancel) | JWT | JwtAuthGuard | ⚠️ findOne has no ownership check |
| Orders (admin) | JWT + Role | ADMIN/MANAGER | ✅ |
| Payments (initiate) | JWT | JwtAuthGuard | ✅ |
| Payments (callbacks) | PUBLIC | None | ⚠️ No SSLCommerz signature verification |
| Delivery (assign) | JWT + Role | ADMIN/MANAGER | ✅ |
| Delivery (agent ops) | JWT + Role | DELIVERY_AGENT | ✅ |
| Tracking (update) | JWT + Role | DELIVERY_AGENT | ✅ |
| Tracking (read) | JWT | JwtAuthGuard | ⚠️ No ownership check |
| Notifications | JWT | JwtAuthGuard | ✅ User-scoped |
| Coupons (admin) | JWT + Role | ADMIN | ✅ |
| Coupons (validate) | JWT | JwtAuthGuard | ✅ |
| Reviews | JWT | JwtAuthGuard | ✅ Ownership enforced |
| Search | PUBLIC | None | ✅ |
| Admin Analytics | JWT + Role | ADMIN (class-level) | ✅ |
| Product Images | JWT | JwtAuthGuard | ⚠️ No role guard on write ops |

**SUPER_ADMIN bypass:** RolesGuard allows SUPER_ADMIN to bypass ALL role checks.

---

# ═══════════════════════════════════════════════════════
# 📊 SECTION 7: FINAL SUMMARY
# ═══════════════════════════════════════════════════════

| Metric | Value |
|--------|-------|
| **Total REST APIs** | **77** |
| **Total WebSocket Events** | **2** (track_order, update_location) |
| **Total Entities** | **17** |
| **Total Event Types** | **8** |
| **Total Modules** | **17** (+ AppModule) |
| **Transaction Usage** | 3 places (Create Order, Cancel Order, Payment Success) |
| **Soft Delete Entities** | 2 (User, Product) |

### Most Complex Module: **ORDERS**
- Full QueryRunner transactions with compensation
- State machine validation for status transitions
- Stock reservation + release + confirmation lifecycle
- Multi-event emission

### Risk Areas
1. **Payment callbacks (POST /payments/success)** — No SSLCommerz hash/signature verification
2. **GET /orders/:id** — No ownership check (any authenticated user can view any order)
3. **GET /tracking/:id/live|history** — No ownership check
4. **Product Images write** — No RBAC guard (any authenticated user can upload/delete)
5. **Image storage in DB (bytea)** — Performance risk at scale

### Performance Bottlenecks
1. **Product Images stored as bytea in PostgreSQL** — Should migrate to S3/CDN
2. **Inventory stock operations** use raw SQL (good for atomicity, but bypasses TypeORM caching)
3. **Search** uses ILIKE — should consider PostgreSQL full-text search or Elasticsearch at scale
4. **N+1 potential** in order queries with eager-loaded items

### Missing Features
1. ❌ Refund system
2. ❌ Wishlist
3. ❌ Multi-vendor / multi-store support
4. ❌ Address book (multiple addresses per user)
5. ❌ Webhook management for payment gateway
6. ❌ Order invoice generation (PDF)
7. ❌ Coupon auto-application in order creation flow
8. ❌ Email queue (currently synchronous)

### Architecture Quality Score: **8.5 / 10**

**Strengths:**
- Clean modular architecture with proper separation of concerns
- Atomic transactions with compensation patterns for critical flows
- Race-condition-safe inventory management via raw SQL
- Event-driven notifications with loose coupling
- Real-time tracking via WebSocket with JWT authentication
- Comprehensive state machine for order lifecycle
- Anti-enumeration on password reset
- Global response standardization

**Weaknesses:**
- Missing payment signature verification
- Some authorization gaps (order/tracking visibility)
- Synchronous email sending
- Image storage strategy needs migration path
- No database migrations (synchronize: true in dev)
