  # 🚀 MinMart Backend Intelligence Map
  ## Complete System Analysis Report

  > **Generated**: 2026-04-25 | **Framework**: NestJS + TypeORM + PostgreSQL
  > **Global Prefix**: `/api/v1` | **Port**: 3000

  ---

  # ═══════════════════════════════════════════════════════
  # 📐 SECTION 1: GLOBAL SYSTEM CONFIGURATION
  # ═══════════════════════════════════════════════════════

  ## 1.1 Bootstrap Configuration (`main.ts`)

  - **Global Prefix**: `api/v1` → All routes start with `/api/v1/`
  - **Helmet**: Security headers enabled
  - **ValidationPipe**: `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`
  - **GlobalExceptionFilter**: Standardized error responses
  - **ResponseInterceptor**: Wraps all responses in standard format
  - **CORS**: Configurable origin via `FRONTEND_URL` env var

  ## 1.2 Global Guards (Applied to ALL routes)

  | Guard | Scope | Bypass |
  |-------|-------|--------|
  | `JwtAuthGuard` | ALL routes | `@Public()` decorator |
  | `ThrottlerGuard` | ALL routes | TTL: 60s, Limit: 100 requests |

  ## 1.3 Standard Response Format

  **SUCCESS:**
  ```json
  {
    "success": true,
    "message": "Request successful",
    "data": { ... },
    "meta": { "total": 100, "page": 1, "limit": 20, "totalPages": 5 }
  }
  ```

  **ERROR:**
  ```json
  {
    "success": false,
    "message": "Validation failed",
    "errorCode": "400",
    "data": null,
    "errors": ["Phone number is required"],
    "timestamp": "2026-04-25T09:00:00.000Z",
    "path": "/api/v1/auth/signup"
  }
  ```

  ## 1.4 System Enums

  **Role** (5 values):
  `SUPER_ADMIN` | `ADMIN` | `MANAGER` | `DELIVERY_AGENT` | `USER`

  **AccountStatus** (3 values):
  `ACTIVE` | `INACTIVE` | `SUSPENDED`

  **OrderStatus** (6 values):
  `PENDING` | `CONFIRMED` | `PROCESSING` | `OUT_FOR_DELIVERY` | `DELIVERED` | `CANCELLED`

  **Order State Machine Transitions:**
  ```
  PENDING       → CONFIRMED, CANCELLED
  CONFIRMED     → PROCESSING, CANCELLED
  PROCESSING    → OUT_FOR_DELIVERY, CANCELLED
  OUT_FOR_DELIVERY → DELIVERED
  DELIVERED     → (terminal)
  CANCELLED     → (terminal)
  ```

  **PaymentStatus** (5 values):
  `PENDING` | `SUCCESS` | `FAILED` | `CANCELLED` | `REFUNDED`

  **DeliveryStatus** (5 values):
  `ASSIGNED` | `ACCEPTED` | `PICKED_UP` | `IN_TRANSIT` | `DELIVERED`

  ## 1.5 Pagination DTO (Shared)

  | Field | Type | Required | Default | Validation |
  |-------|------|----------|---------|------------|
  | `page` | number | No | 1 | `@IsInt`, `@Min(1)` |
  | `limit` | number | No | 20 | `@IsInt`, `@Min(1)` |
  | `sortBy` | string | No | `created_at` | `@IsString` |
  | `sortOrder` | string | No | `DESC` | `@IsIn(['ASC','DESC'])` |

  ---

  # ═══════════════════════════════════════════════════════
  # 📦 SECTION 2: MODULE-BY-MODULE API INTELLIGENCE
  # ═══════════════════════════════════════════════════════

  ---

  ## ═══════════════════════════════════════════
  ## MODULE: AUTHENTICATION
  ## Controller: `AuthenticationController` → `@Controller('auth')`
  ## ═══════════════════════════════════════════

  ### API 1: POST `/api/v1/auth/signup`
  **Auth**: PUBLIC | **Roles**: NONE

  **Request Body (SignupDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `full_name` | string | No | `@MaxLength(100)` |
  | `email` | string | No | `@IsEmail` |
  | `phone` | string | **YES** | `@IsMobilePhone('bn-BD')` — Bangladeshi format |
  | `password` | string | **YES** | `@MinLength(6)`, `@MaxLength(50)` |
  | `address` | string | No | `@MaxLength(500)` |

  **Business Flow:**
  1. Hash password via `bcrypt`
  2. Check phone uniqueness → `ConflictException` if exists
  3. Check email uniqueness (if provided) → `ConflictException` if exists
  4. Create User record (role=USER, status=ACTIVE)
  5. Send welcome email (non-blocking, failure logged)
  6. Generate JWT Access Token (15m) + Refresh Token (7d)
  7. Hash refresh token → store in `users.refresh_token`
  8. Return user info + tokens

  **DB Operations:** INSERT `users`; UPDATE `users.refresh_token`
  **Side Effects:** Email: Welcome email via `EmailService.sendWelcomeEmail()`
  **Edge Cases:** Duplicate phone → 409; Duplicate email → 409; Email send failure → logged, not thrown

  **Response Example:**
  ```json
  {
    "message": "Account created successfully",
    "user": { "id": 1, "full_name": "Alamin", "email": "a@b.com", "phone": "01712345678", "role": "USER" },
    "access_token": "eyJ...",
    "refresh_token": "eyJ..."
  }
  ```

  ---

  ### API 2: POST `/api/v1/auth/login`
  **Auth**: PUBLIC | **HttpCode**: 200

  **Request Body (LoginDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `phone` | string | **YES** | `@IsMobilePhone('bn-BD')` |
  | `password` | string | **YES** | `@MinLength(6)` |

  **Business Flow:**
  1. Find user by phone (with `password` and `refresh_token` selected)
  2. Check account status → `ForbiddenException` if SUSPENDED or INACTIVE
  3. Compare password with bcrypt → `UnauthorizedException` if mismatch
  4. Generate new token pair
  5. Hash + store refresh token

  **DB Operations:** SELECT `users`; UPDATE `users.refresh_token`
  **Edge Cases:** Wrong phone → 401; Wrong password → 401; Suspended → 403; Inactive → 403

  ---

  ### API 3: POST `/api/v1/auth/refresh`
  **Auth**: PUBLIC | **HttpCode**: 200

  **Request Body (RefreshTokenDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `refresh_token` | string | **YES** | `@IsNotEmpty`, `@IsString` |

  **Business Flow:**
  1. Verify refresh token JWT with `JWT_REFRESH_SECRET`
  2. Find user by phone from payload
  3. Compare provided token with stored hashed token
  4. Generate new token pair, rotate refresh token

  **DB Operations:** SELECT `users`; UPDATE `users.refresh_token`

  ---

  ### API 4: POST `/api/v1/auth/logout`
  **Auth**: JWT REQUIRED | **HttpCode**: 200

  **Business Flow:**
  1. Extract `userId` from JWT payload (`sub`)
  2. Set `users.refresh_token = NULL`

  **DB Operations:** UPDATE `users.refresh_token`

  ---

  ### API 5: POST `/api/v1/auth/forgot-password`
  **Auth**: PUBLIC | **HttpCode**: 200

  **Request Body (ForgotPasswordDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `email` | string | **YES** | `@IsEmail` |

  **Business Flow:**
  1. Find user by email
  2. **Always return success** (prevents email enumeration)
  3. Generate 32-byte random token → hash with bcrypt
  4. Store hashed token + expiry (30 min) in user record
  5. Build reset URL: `{FRONTEND_URL}/reset-password?token={raw}&email={email}`
  6. Send password reset email

  **DB Operations:** SELECT `users`; UPDATE `users.password_reset_token`, `password_reset_expires`
  **Side Effects:** Email: Password reset link via `EmailService.sendPasswordResetEmail()`
  **Security:** Anti-enumeration: always returns same message regardless of email existence

  ---

  ### API 6: POST `/api/v1/auth/reset-password`
  **Auth**: PUBLIC | **HttpCode**: 200

  **Request Body (ResetPasswordDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `email` | string | **YES** | `@IsEmail` |
  | `token` | string | **YES** | `@IsString` |
  | `new_password` | string | **YES** | `@MinLength(6)`, `@MaxLength(50)` |

  **Business Flow:**
  1. Find user by email (with reset token fields selected)
  2. Validate token exists and not expired
  3. Compare raw token with hashed stored token
  4. Hash new password → update user
  5. Clear reset token fields

  **DB Operations:** SELECT `users`; UPDATE `users.password`, `password_reset_token=NULL`, `password_reset_expires=NULL`

  ---

  ## ═══════════════════════════════════════════
  ## MODULE: USERS
  ## Controller: `UsersController` → `@Controller('users')`
  ## ═══════════════════════════════════════════

  ### API 7: GET `/api/v1/users/profile`
  **Auth**: JWT REQUIRED | **Roles**: ANY AUTHENTICATED

  **Business Flow:** Fetch own user by ID from JWT `sub` claim
  **DB Operations:** SELECT `users` WHERE id = userId

  ---

  ### API 8: PATCH `/api/v1/users/profile`
  **Auth**: JWT REQUIRED | **Roles**: ANY AUTHENTICATED

  **Request Body (UpdateProfileDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `full_name` | string | No | `@MaxLength(100)` |
  | `email` | string | No | `@IsEmail` |
  | `address` | string | No | `@MaxLength(500)` |
  | `gender` | string | No | `@MaxLength(20)` |
  | `avatar_url` | string | No | `@MaxLength(500)` |

  **Business Flow:**
  1. Fetch user by ID
  2. If email changing → check uniqueness → `ConflictException` if taken
  3. Merge DTO fields onto user
  4. Save

  **DB Operations:** SELECT `users`; UPDATE `users`

  ---

  ### API 9: GET `/api/v1/users`
  **Auth**: JWT REQUIRED | **Roles**: ADMIN, MANAGER

  **Query Params:** `page`, `limit`, `sortBy`, `sortOrder`, `search`, `role`

  **Business Flow:**
  1. Build QueryBuilder with ILIKE search across `full_name`, `email`, `phone`
  2. Filter by role if provided
  3. Paginate and return

  **DB Operations:** SELECT `users` with pagination

  ---

  ### API 10: GET `/api/v1/users/:id`
  **Auth**: JWT REQUIRED | **Roles**: ADMIN
  **Path Params:** `id` (number, ParseIntPipe)

  ---

  ### API 11: PATCH `/api/v1/users/:id/status`
  **Auth**: JWT REQUIRED | **Roles**: ADMIN

  **Request Body (UpdateUserStatusDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `status` | AccountStatus | **YES** | `@IsEnum(AccountStatus)` — ACTIVE/INACTIVE/SUSPENDED |

  **Edge Cases:** Cannot change SUPER_ADMIN status → `ForbiddenException`

  ---

  ### API 12: PATCH `/api/v1/users/:id/role`
  **Auth**: JWT REQUIRED | **Roles**: SUPER_ADMIN ONLY

  **Request Body (UpdateUserRoleDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `role` | Role | **YES** | `@IsEnum(Role)` |

  **Edge Cases:** Cannot change another SUPER_ADMIN's role → `ForbiddenException`

  ---

  ## ═══════════════════════════════════════════
  ## MODULE: PRODUCTS
  ## Controller: `ProductsController` → `@Controller('products')`
  ## ═══════════════════════════════════════════

  ### API 13: POST `/api/v1/products`
  **Auth**: JWT REQUIRED | **Roles**: ADMIN, MANAGER

  **Request Body (CreateProductDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `name` | string | **YES** | `@MaxLength(255)` |
  | `description` | string | No | `@IsString` |
  | `price` | number | **YES** | `@Min(0)`, max 2 decimals |
  | `discount_price` | number | No | `@Min(0)`, max 2 decimals |
  | `sku` | string | **YES** | `@MaxLength(100)`, unique |
  | `category_id` | number | No | `@IsNumber` |
  | `weight` | number | No | `@Min(0)`, max 2 decimals |
  | `is_featured` | boolean | No | `@IsBoolean` |

  **DB Operations:** INSERT `products`

  ---

  ### API 14: GET `/api/v1/products`
  **Auth**: PUBLIC

  **Query Params (ProductFilterDto extends PaginationQueryDto):**

  | Param | Type | Validation |
  |-------|------|------------|
  | `search` | string | ILIKE on name + description |
  | `category_id` | number | exact match |
  | `min_price` | number | `@Min(0)` |
  | `max_price` | number | `@Min(0)` |
  | `min_rating` | number | `@Min(0)`, `@Max(5)` |
  | `in_stock` | string | `true`/`false`/`1`/`0` |
  | `is_featured` | string | `true`/`false`/`1`/`0` |
  | `status` | string | `ACTIVE`/`INACTIVE` |

  **Business Flow:**
  1. QueryBuilder with LEFT JOINs to `category`, `images`, `inventory`
  2. Apply all filters
  3. Default: only `ACTIVE` products shown
  4. Safe sort whitelist: `created_at`, `price`, `name`, `average_rating`, `total_reviews`

  ---

  ### API 15: GET `/api/v1/products/:id`
  **Auth**: PUBLIC
  **Relations loaded:** `images`, `inventory`, `category`

  ### API 16: PATCH `/api/v1/products/:id`
  **Auth**: JWT | **Roles**: ADMIN, MANAGER
  **Body**: `UpdateProductDto` (PartialType of CreateProductDto — all fields optional)

  ### API 17: DELETE `/api/v1/products/:id`
  **Auth**: JWT | **Roles**: ADMIN, MANAGER
  **Type**: SOFT DELETE (`softRemove`)

  ### API 18: PATCH `/api/v1/products/:id/restore`
  **Auth**: JWT | **Roles**: ADMIN ONLY
  **Type**: Restore soft-deleted product

  ---

  ## ═══════════════════════════════════════════
  ## MODULE: CATEGORIES
  ## Controller: `CategoriesController` → `@Controller('categories')`
  ## ═══════════════════════════════════════════

  ### API 19: POST `/api/v1/categories`
  **Auth**: JWT | **Roles**: ADMIN

  **Request Body (CreateCategoryDto):**

  | Field | Type | Required | Validation |
  |-------|------|----------|------------|
  | `name` | string | **YES** | `@MaxLength(100)` |
  | `slug` | string | No | Auto-generated from name if missing |
  | `description` | string | No | |
  | `image_url` | string | No | |
  | `parent_id` | number | No | For subcategories |
  | `sort_order` | number | No | |
  | `is_active` | boolean | No | |

  **Business Flow:** Auto-generate slug: `name.toLowerCase().replace(/[^a-z0-9]+/g, '-')`

  ### API 20: GET `/api/v1/categories` — PUBLIC, returns all with children + parent
  ### API 21: GET `/api/v1/categories/tree` — PUBLIC, returns root categories with nested children (2 levels)
  ### API 22: GET `/api/v1/categories/:id` — PUBLIC, includes products, images, inventory, children, parent

  ### API 23: PATCH `/api/v1/categories/:id`
  **Auth**: JWT | **Roles**: ADMIN
  **Edge Case:** Cannot set self as parent → `BadRequestException`

  ### API 24: DELETE `/api/v1/categories/:id`
  **Auth**: JWT | **Roles**: ADMIN
  **Edge Cases:** Cannot delete if products assigned; Cannot delete if has children → `BadRequestException`
  **Type**: HARD DELETE

  ### API 25: GET `/api/v1/categories/:id/products`
  **Auth**: PUBLIC
  **Query Params:** `page`, `limit`, `search`
