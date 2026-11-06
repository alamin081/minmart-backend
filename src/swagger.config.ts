import { DocumentBuilder, OpenAPIObject } from '@nestjs/swagger';

/**
 * The OpenAPI document settings, shared by main.ts (/docs outside
 * production) and scripts/export-openapi.ts (docs/api/openapi.json), so
 * the served and the exported contract cannot drift apart.
 */
export function buildSwaggerConfig(): Omit<OpenAPIObject, 'paths'> {
  return new DocumentBuilder()
    .setTitle('MinMart API')
    .setDescription('MinMart Grocery E-Commerce REST API Documentation')
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .addTag('Auth', 'User authentication — signup, login, token refresh, password reset')
    .addTag('Users', 'User profile and admin user management')
    .addTag('User Segments', 'User segment requests and admin verification')
    .addTag('Products', 'Product CRUD, variants, tags, and attributes')
    .addTag('Categories', 'Category tree, CRUD, images, and product listing')
    .addTag('Orders', 'Order creation, listing, status updates, and invoices')
    .addTag('Cart', 'Shopping cart management')
    .addTag('Payments', 'Payment initiation and SSLCommerz IPN callbacks')
    .addTag('Inventory', 'Stock management, restocking, reservations, batches, and movements')
    .addTag('Coupons', 'Coupon CRUD and validation')
    .addTag('Delivery', 'Delivery assignment and status tracking')
    .addTag('Reviews', 'Product reviews — create, update, delete')
    .addTag('Admin', 'Admin analytics — sales, revenue, orders, stock alerts')
    .addTag('Purchase Orders', 'Purchase order management and stock receiving')
    .addTag('Product Images', 'Product image upload, serving, and management')
    .addTag('Notifications', 'User notifications and read status')
    .addTag('Audit', 'Audit trail logs')
    .addTag('Brands', 'Brand CRUD')
    .addTag('Tags', 'Product tag CRUD')
    .addTag('Warehouses', 'Warehouse CRUD')
    .addTag('Suppliers', 'Supplier CRUD')
    .addTag('Settings', 'System settings management')
    .addTag('Wishlists', 'User wishlist management')
    .addTag('Search', 'Product search, suggestions, and search analytics')
    .addTag('Tracking', 'Delivery location tracking')
    .addTag('User Addresses', 'User address CRUD')
    .addTag('Collections', 'Product collection CRUD, manual/auto collections')
    .addTag('Location', 'Reverse geocoding and serviceability checks')
    .addTag('Promo Banners', 'Promotional banner management')
    .addTag('Homepage Layouts', 'Homepage layout zone configuration')
    .addTag('Storage Admin', 'Storage provider configuration (Super Admin)')
    .addTag('Storage', 'Public blob serving for DB-stored assets')
    .build();
}
