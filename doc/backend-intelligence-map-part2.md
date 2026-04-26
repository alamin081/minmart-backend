# 🚀 MinMart Backend Intelligence Map — Part 2
## Modules: Inventory → Cart → Orders → Payments → Delivery → Tracking

---

## ═══════════════════════════════════════════
## MODULE: INVENTORY
## Controller: `InventoryController` → `@Controller('inventory')`
## CLASS-LEVEL GUARD: `@UseGuards(RolesGuard)` `@Roles(ADMIN, MANAGER)`
## ═══════════════════════════════════════════

### API 26: POST `/api/v1/inventory`
**Auth**: JWT | **Roles**: ADMIN, MANAGER

**Request Body (CreateInventoryDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `product_id` | number | **YES** | `@IsNumber` |
| `store_id` | number | No | `@IsNumber` |
| `stock` | number | **YES** | `@Min(0)` |
| `low_stock_threshold` | number | No | `@Min(1)`, default: 10 |

**Business Flow:**
1. Validate product exists → `NotFoundException`
2. Create inventory record with `reserved_stock=0`
3. Auto-set status: `stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK'`

**DB Operations:** SELECT `products`; INSERT `inventory`

---

### API 27: GET `/api/v1/inventory/product/:id`
**Auth**: JWT | **Roles**: ADMIN, MANAGER
**Returns:** All inventory records for a product (multi-store)

### API 28: PATCH `/api/v1/inventory/:id`
**Auth**: JWT | **Roles**: ADMIN, MANAGER

**Request Body (UpdateInventoryDto):**

| Field | Type | Required |
|-------|------|----------|
| `stock` | number | No |
| `reserved_stock` | number | No |
| `status` | 'IN_STOCK' \| 'OUT_OF_STOCK' | No |

**Business Flow:**
1. Find inventory by ID → `NotFoundException`
2. Merge DTO
3. Auto-recalculate status based on `(stock - reserved_stock)` vs `low_stock_threshold`

---

### InventoryService — Internal Methods (NOT exposed as APIs)

**`reserveStock(productId, quantity)`** — Called by OrdersService
- **RACE-CONDITION SAFE**: Uses raw SQL atomic `UPDATE ... WHERE stock - reserved_stock >= quantity RETURNING id`
- If no rows returned → `BadRequestException` (insufficient stock)
- After reservation, checks if low stock → emits `inventory.low_stock` event

**`releaseStock(productId, quantity)`** — Called on order cancellation
- Raw SQL: `SET reserved_stock = GREATEST(reserved_stock - qty, 0)`
- Emits `inventory.updated` event

**`confirmStockDeduction(productId, quantity)`** — Called on order delivery
- Raw SQL: decrements BOTH `stock` and `reserved_stock`
- Emits `inventory.updated` event

---

## ═══════════════════════════════════════════
## MODULE: CART
## Controller: `CartController` → `@Controller('cart')`
## ALL ENDPOINTS: JWT REQUIRED (no @Public)
## ═══════════════════════════════════════════

### API 29: GET `/api/v1/cart`
**Auth**: JWT | **Roles**: ANY AUTHENTICATED

**Business Flow:**
1. Find cart for user, with relations `items → product → images`
2. If no cart exists → auto-create empty cart
3. Return cart with items

**DB Operations:** SELECT `carts` + JOIN `cart_items` + JOIN `products` + JOIN `product_images`; possibly INSERT `carts`

---

### API 30: POST `/api/v1/cart/items`
**Auth**: JWT

**Request Body (AddCartItemDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `product_id` | number | **YES** | `@IsNumber` |
| `quantity` | number | No | `@Min(1)`, default: 1 |

**Business Flow:**
1. Get or create cart
2. Validate product exists → `NotFoundException`
3. If product already in cart → **increment** quantity
4. If not in cart → create new CartItem with `unit_price = discount_price || price`
5. Return updated full cart

**DB Operations:** SELECT `carts`; SELECT `products`; INSERT or UPDATE `cart_items`

---

### API 31: PATCH `/api/v1/cart/items/:id`
**Auth**: JWT
**Path Params:** `id` — cart item ID

**Request Body (UpdateCartItemDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `quantity` | number | **YES** | `@Min(1)` |

---

### API 32: DELETE `/api/v1/cart/items/:id`
**Auth**: JWT | Removes single item from cart

### API 33: DELETE `/api/v1/cart`
**Auth**: JWT | Clears entire cart (removes all items)

---

## ═══════════════════════════════════════════
## MODULE: ORDERS ⭐ (MOST COMPLEX MODULE)
## Controller: `OrdersController` → `@Controller('orders')`
## ═══════════════════════════════════════════

### API 34: POST `/api/v1/orders`
**Auth**: JWT | **Roles**: ANY AUTHENTICATED

**Request Body (CreateOrderDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `items` | OrderItemDto[] | **YES** | `@ArrayMinSize(1)`, `@ValidateNested` |
| `items[].product_id` | number | **YES** | `@IsNumber` |
| `items[].quantity` | number | **YES** | `@Min(1)` |
| `shipping_address` | string | **YES** | `@MaxLength(500)` |
| `shipping_phone` | string | **YES** | `@MaxLength(20)` |
| `shipping_email` | string | No | `@MaxLength(150)` |
| `payment_method` | string | No | `@MaxLength(50)`, default: 'COD' |
| `coupon_code` | string | No | `@MaxLength(50)` |
| `notes` | string | No | `@MaxLength(500)` |

**Business Flow (TRANSACTIONAL — QueryRunner):**
```
1. createQueryRunner() → connect() → startTransaction()
2. FOR EACH item in dto.items:
   a. Find Product (must be ACTIVE) → NotFoundException if not
   b. Calculate unitPrice = discount_price || price
   c. Calculate itemTotal = unitPrice * quantity
   d. Accumulate totalAmount
3. FOR EACH item → inventoryService.reserveStock(product_id, quantity)
   → BadRequestException if insufficient stock
   → Track reserved items for compensation
4. Generate order_number: "MM-{base36_timestamp}-{random4}"
5. Create Order record (status=PENDING)
6. Create OrderStatusHistory (to_status=PENDING, note="Order created")
7. commitTransaction()
8. EMIT EVENT: 'order.created' { orderId, orderNumber, userId, totalAmount }
9. Return saved Order

ON ERROR:
  → rollbackTransaction()
  → FOR EACH reserved item → inventoryService.releaseStock() [compensation]
  → Log compensation failures
  → Re-throw original error
FINALLY:
  → queryRunner.release()
```

**DB Operations:**
- SELECT `products` (per item)
- UPDATE `inventory` (reserveStock — raw SQL)
- INSERT `orders`
- INSERT `order_items` (cascade)
- INSERT `order_status_history`

**Events Emitted:** `order.created`
**Side Effects:** NotificationsService creates user notification

---

### API 35: GET `/api/v1/orders`
**Auth**: JWT | **Roles**: ADMIN, MANAGER

**Query Params:** PaginationQueryDto + `status?: OrderStatus`
**Relations loaded:** `user`, `items`, `items.product`

---

### API 36: GET `/api/v1/orders/my`
**Auth**: JWT | **Roles**: ANY AUTHENTICATED
**Returns:** Current user's orders with pagination

---

### API 37: GET `/api/v1/orders/:id`
**Auth**: JWT
**Relations loaded:** `items`, `items.product`, `user`, `status_history`, `status_history.changed_by`

---

### API 38: PATCH `/api/v1/orders/:id/status`
**Auth**: JWT | **Roles**: ADMIN, MANAGER

**Request Body (UpdateOrderStatusDto):**

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| `status` | OrderStatus | **YES** | `@IsEnum(OrderStatus)` |
| `note` | string | No | `@IsString` |

**Business Flow:**
1. Find order with items → `NotFoundException`
2. Validate state machine transition → `BadRequestException` if invalid
3. Update status, save
4. Log to `order_status_history`
5. **If status = DELIVERED:** FOR EACH item → `inventoryService.confirmStockDeduction()`
   (moves stock from reserved → actually deducted)
6. EMIT EVENT: `order.status_changed`

**Events:** `order.status_changed` { orderId, orderNumber, fromStatus, toStatus }

---

### API 39: POST `/api/v1/orders/:id/cancel`
**Auth**: JWT | **Roles**: ANY AUTHENTICATED

**Request Body:** `reason?: string` (raw @Body)

**Business Flow (TRANSACTIONAL — QueryRunner):**
```
1. startTransaction()
2. Find order with items + user → NotFoundException
3. Validate CANCELLED is a valid transition from current status → BadRequestException
4. Set status=CANCELLED, cancelled_reason
5. Log to order_status_history
6. commitTransaction()
7. FOR EACH item → inventoryService.releaseStock() [outside transaction]
8. EMIT EVENT: 'order.cancelled'

ON ERROR:
  → rollbackTransaction()
  → Compensate any already-released stock by re-reserving
```

**Events:** `order.cancelled` { orderId, orderNumber }

---

## ═══════════════════════════════════════════
## MODULE: PAYMENTS
## Controller: `PaymentsController` → `@Controller('payments')`
## Payment Gateway: SSLCommerz (Bangladesh)
## ═══════════════════════════════════════════

### API 40: POST `/api/v1/payments/initiate/:orderId`
**Auth**: JWT

**Business Flow:**
1. Find order belonging to current user → `NotFoundException`
2. Validate order is PENDING → `BadRequestException`
3. Check no existing SUCCESS payment → `BadRequestException`
4. Generate transaction ID: `TXN-{timestamp}-{random6}`
5. Create Payment record (status=PENDING)
6. Build SSLCommerz payload (store_id, amounts, customer info, callback URLs)
7. Initialize SSLCommerz session → get `GatewayPageURL`
8. Save gateway URL and response to payment
9. Return `{ payment_url, transaction_id }`

**DB Operations:** SELECT `orders`; SELECT `payments`; INSERT `payments`; UPDATE `payments`

---

### API 41: POST `/api/v1/payments/success`
**Auth**: PUBLIC (gateway callback)

**Business Flow (TRANSACTIONAL — QueryRunner):**
```
1. Extract tran_id from body
2. startTransaction()
3. Find payment by transaction_id → NotFoundException
4. IDEMPOTENT CHECK: if already SUCCESS → return "already processed"
5. Set payment.status=SUCCESS, paid_at=now
6. Set order.status=CONFIRMED
7. commitTransaction()
8. EMIT EVENT: 'payment.success'
```

**Events:** `payment.success` { orderId, orderNumber, transactionId, amount }

---

### API 42: POST `/api/v1/payments/fail` — PUBLIC
Sets payment status to FAILED (idempotent, only if PENDING)

### API 43: POST `/api/v1/payments/cancel` — PUBLIC
Sets payment status to CANCELLED (idempotent, only if PENDING)

### API 44: POST `/api/v1/payments/ipn` — PUBLIC
Same handler as success (IPN endpoint for SSLCommerz)

### API 45: GET `/api/v1/payments/order/:orderId`
**Auth**: JWT | Returns payment record for an order

---

## ═══════════════════════════════════════════
## MODULE: DELIVERY
## Controller: `DeliveryController` → `@Controller('deliveries')`
## ═══════════════════════════════════════════

### API 46: POST `/api/v1/deliveries/assign`
**Auth**: JWT | **Roles**: ADMIN, MANAGER

**Request Body:** `order_id: number`, `agent_id: number` (raw @Body)

**Business Flow:**
1. Find order → `NotFoundException`
2. Find agent (must have DELIVERY_AGENT role) → `NotFoundException`
3. If delivery already exists for order → reassign agent
4. Else → create new Delivery (status=ASSIGNED)
5. EMIT EVENT: `delivery.assigned`

**Events:** `delivery.assigned` { deliveryId, orderId, agentId }
**Side Effects:** NotificationsService creates notification for agent

---

### API 47: PATCH `/api/v1/deliveries/:id/accept`
**Auth**: JWT | **Roles**: DELIVERY_AGENT
Sets `status=ACCEPTED`, `accepted_at=now`

### API 48: PATCH `/api/v1/deliveries/:id/pickup`
**Auth**: JWT | **Roles**: DELIVERY_AGENT
Sets `status=PICKED_UP`, `picked_up_at=now`
**Side Effect:** Updates `order.status = OUT_FOR_DELIVERY`
**Events:** `delivery.status_changed`

### API 49: PATCH `/api/v1/deliveries/:id/deliver`
**Auth**: JWT | **Roles**: DELIVERY_AGENT
Sets `status=DELIVERED`, `delivered_at=now`
**Side Effect:** Updates `order.status = DELIVERED`
**Events:** `delivery.status_changed`

### API 50: GET `/api/v1/deliveries/my`
**Auth**: JWT | **Roles**: DELIVERY_AGENT
Returns all deliveries assigned to current agent

### API 51: GET `/api/v1/deliveries/order/:orderId`
**Auth**: JWT | Returns delivery info for an order

---

## ═══════════════════════════════════════════
## MODULE: TRACKING (REST + WebSocket)
## Controller: `TrackingController` → `@Controller('tracking')`
## Gateway: `TrackingGateway` → namespace `/tracking`
## ═══════════════════════════════════════════

### API 52: POST `/api/v1/tracking/:deliveryId/update`
**Auth**: JWT | **Roles**: DELIVERY_AGENT
**Body:** `{ latitude: number, longitude: number }`
Creates tracking log record

### API 53: GET `/api/v1/tracking/:deliveryId/live`
**Auth**: JWT
Returns latest tracking log for a delivery

### API 54: GET `/api/v1/tracking/:deliveryId/history`
**Auth**: JWT
Returns all tracking logs ordered by timestamp ASC

---

### WebSocket Gateway: `/tracking`

**Connection Auth:** JWT token via `Authorization` header or `auth.token`
- On connect: verify JWT, store agent socket mapping
- On disconnect: clean up socket mapping

**Event: `track_order`** (Client → Server)
- Payload: `{ orderId: number }`
- Action: Client joins room `order_{orderId}`
- Response: `{ event: 'tracking_started', data: { orderId } }`

**Event: `update_location`** (Agent → Server → Clients)
- Payload: `{ deliveryId, orderId, latitude, longitude }`
- Validation: Must be DELIVERY_AGENT role
- Action: Save to `tracking_logs` DB, broadcast to room `order_{orderId}`
- Broadcast event: `location_update` → `{ latitude, longitude, timestamp }`

---
