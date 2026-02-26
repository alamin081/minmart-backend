# 🛒 MinMart Backend API

MinMart Backend API is a RESTful backend service for managing products, inventory, orders, and customers for an e-commerce platform.  
Built to support admin, customer, and guest checkout workflows with scalable inventory control.

---

## 🚀 Tech Stack

- **Backend:** NestJS
- **Database:** PostgreSQL
- **ORM:** TypeORM
- **Auth:** JWT
- **Storage:** Local / Cloud (not implemented yet)

---

## 📌 Base URL

## http://localhost:3000

## 1️⃣ Product APIs (Core Entity)

| Title              | Method | Route         | Description                                        |
| ------------------ | ------ | ------------- | -------------------------------------------------- |
| Create Product     | POST   | /products     | Admin creates a new product                        |
| Get All Products   | GET    | /products     | View all products (Admin / Customer)               |
| Get Single Product | GET    | /products/:id | Get product details with images & inventory        |
| Update Product     | PATCH  | /products/:id | Admin updates product info                         |
| Delete Product     | DELETE | /products/:id | Delete product (cascade delete inventory & images) |

---

## 2️⃣ Product Image APIs

| Title                | Method | Route                      | Description                 |
| -------------------- | ------ | -------------------------- | --------------------------- |
| Upload Product Image | POST   | /product-images            | Upload image (DB or Cloud)  |
| Get Product Images   | GET    | /product-images/:productId | Get all images of a product |
| Delete Product Image | DELETE | /product-images/:id        | Delete a product image      |

**Notes:**

- Supports multiple images per product
- One image can be marked as primary

---

## 3️⃣ Inventory APIs (Stock Management)

| Title                    | Method | Route                  | Description                            |
| ------------------------ | ------ | ---------------------- | -------------------------------------- |
| Add Inventory            | POST   | /inventory             | Add stock for a product                |
| Get Inventory by Product | GET    | /inventory/product/:id | Get stock entries for a product        |
| Update Inventory         | PATCH  | /inventory/:id         | Update stock / reserved stock / status |
| Reserve Stock            | POST   | /inventory/reserve/:id | Reserve stock during order placement   |

**Inventory Fields:**

- `stock`
- `reserved_stock`
- `status` (AVAILABLE / OUT_OF_STOCK)

---

## 4️⃣ Customer APIs (Optional – Logged-in Users)

| Title           | Method | Route          | Description               |
| --------------- | ------ | -------------- | ------------------------- |
| Create Customer | POST   | /customers     | Register a new customer   |
| Get Customer    | GET    | /customers/:id | Get customer information  |
| Update Customer | PATCH  | /customers/:id | Update customer details   |
| Delete Customer | DELETE | /customers/:id | Delete a customer account |

---

## 5️⃣ Order APIs

| Title                  | Method | Route                | Description                       |
| ---------------------- | ------ | -------------------- | --------------------------------- |
| Create Order           | POST   | /orders              | Create order (guest or logged-in) |
| Get All Orders         | GET    | /orders              | Admin view of all orders          |
| Get Orders by Customer | GET    | /orders/customer/:id | Get orders of a customer          |

**Order Supports:**

- Guest checkout
- Logged-in customer orders
- Multiple products per order

---

## 6️⃣ Advanced / Future APIs (Next Phase)

| Title                    | Method | Route                              | Description                      |
| ------------------------ | ------ | ---------------------------------- | -------------------------------- |
| Add Order Items          | POST   | /order-items                       | Add products & quantity to order |
| Get Order Items          | GET    | /order-items/:orderId              | List all items in an order       |
| Check Available Stock    | GET    | /inventory/available/:productId    | Check stock before checkout      |
| Search / Filter Products | GET    | /products?category=&minPrice=&tag= | Product filtering & search       |
| Payment Processing       | POST   | /payments                          | Process payment                  |
| Payment Status           | GET    | /payments/:orderId                 | Get payment status               |
