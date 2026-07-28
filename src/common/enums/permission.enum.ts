import { Role } from './role.enum';

/**
 * Action-based permission strings following module:action pattern.
 * Used with @Permissions() decorator and PermissionsGuard.
 */
export enum Permission {
  // Products
  PRODUCTS_CREATE = 'products:create',
  PRODUCTS_READ = 'products:read',
  PRODUCTS_UPDATE = 'products:update',
  PRODUCTS_DELETE = 'products:delete',

  // Categories
  CATEGORIES_CREATE = 'categories:create',
  CATEGORIES_READ = 'categories:read',
  CATEGORIES_UPDATE = 'categories:update',
  CATEGORIES_DELETE = 'categories:delete',

  // Orders
  ORDERS_CREATE = 'orders:create',
  ORDERS_READ = 'orders:read',
  ORDERS_READ_OWN = 'orders:read_own',
  ORDERS_UPDATE_STATUS = 'orders:update_status',
  ORDERS_CANCEL = 'orders:cancel',

  // Inventory
  INVENTORY_CREATE = 'inventory:create',
  INVENTORY_READ = 'inventory:read',
  INVENTORY_UPDATE = 'inventory:update',

  // Users
  USERS_READ = 'users:read',
  USERS_UPDATE = 'users:update',
  USERS_MANAGE_ROLES = 'users:manage_roles',
  USERS_MANAGE_STATUS = 'users:manage_status',

  // Payments
  PAYMENTS_READ = 'payments:read',
  PAYMENTS_INITIATE = 'payments:initiate',

  // Delivery
  DELIVERY_ASSIGN = 'delivery:assign',
  DELIVERY_UPDATE = 'delivery:update',
  DELIVERY_READ = 'delivery:read',
  DELIVERY_READ_OWN = 'delivery:read_own',

  // Tracking
  TRACKING_UPDATE = 'tracking:update',
  TRACKING_READ = 'tracking:read',

  // Coupons
  COUPONS_CREATE = 'coupons:create',
  COUPONS_READ = 'coupons:read',
  COUPONS_UPDATE = 'coupons:update',
  COUPONS_DELETE = 'coupons:delete',
  COUPONS_VALIDATE = 'coupons:validate',

  // Reviews
  REVIEWS_CREATE = 'reviews:create',
  REVIEWS_READ = 'reviews:read',
  REVIEWS_UPDATE_OWN = 'reviews:update_own',
  REVIEWS_DELETE = 'reviews:delete',

  // Notifications
  NOTIFICATIONS_READ = 'notifications:read',

  // Admin Analytics
  ADMIN_ANALYTICS = 'admin:analytics',

  // Banners
  BANNERS_CREATE = 'banners:create',
  BANNERS_READ = 'banners:read',
  BANNERS_UPDATE = 'banners:update',
  BANNERS_DELETE = 'banners:delete',

  // Product Display
  PRODUCT_DISPLAY_READ = 'product_display:read',
  PRODUCT_DISPLAY_MANAGE = 'product_display:manage',
  PRODUCT_DISPLAY_TEMPLATE_MANAGE = 'product_display:template_manage',
}

/**
 * Role → Permissions mapping.
 * SUPER_ADMIN is handled by bypass logic in the guard, so not listed here.
 */
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  [Role.SUPER_ADMIN]: Object.values(Permission), // all permissions

  [Role.ADMIN]: [
    // Products
    Permission.PRODUCTS_CREATE,
    Permission.PRODUCTS_READ,
    Permission.PRODUCTS_UPDATE,
    Permission.PRODUCTS_DELETE,
    // Categories
    Permission.CATEGORIES_CREATE,
    Permission.CATEGORIES_READ,
    Permission.CATEGORIES_UPDATE,
    Permission.CATEGORIES_DELETE,
    // Orders
    Permission.ORDERS_CREATE,
    Permission.ORDERS_READ,
    Permission.ORDERS_UPDATE_STATUS,
    Permission.ORDERS_CANCEL,
    // Inventory
    Permission.INVENTORY_CREATE,
    Permission.INVENTORY_READ,
    Permission.INVENTORY_UPDATE,
    // Users
    Permission.USERS_READ,
    Permission.USERS_UPDATE,
    Permission.USERS_MANAGE_STATUS,
    // Payments
    Permission.PAYMENTS_READ,
    // Delivery
    Permission.DELIVERY_ASSIGN,
    Permission.DELIVERY_UPDATE,
    Permission.DELIVERY_READ,
    // Tracking
    Permission.TRACKING_READ,
    // Coupons
    Permission.COUPONS_CREATE,
    Permission.COUPONS_READ,
    Permission.COUPONS_UPDATE,
    Permission.COUPONS_DELETE,
    // Reviews
    Permission.REVIEWS_READ,
    Permission.REVIEWS_DELETE,
    // Notifications
    Permission.NOTIFICATIONS_READ,
    // Admin
    Permission.ADMIN_ANALYTICS,
    // Banners
    Permission.BANNERS_CREATE,
    Permission.BANNERS_READ,
    Permission.BANNERS_UPDATE,
    Permission.BANNERS_DELETE,
    // Product Display
    Permission.PRODUCT_DISPLAY_READ,
    Permission.PRODUCT_DISPLAY_MANAGE,
    Permission.PRODUCT_DISPLAY_TEMPLATE_MANAGE,
  ],

  [Role.MANAGER]: [
    Permission.PRODUCTS_CREATE,
    Permission.PRODUCTS_READ,
    Permission.PRODUCTS_UPDATE,
    Permission.CATEGORIES_READ,
    Permission.ORDERS_READ,
    Permission.ORDERS_UPDATE_STATUS,
    Permission.INVENTORY_READ,
    Permission.INVENTORY_UPDATE,
    Permission.DELIVERY_READ,
    Permission.COUPONS_READ,
    Permission.COUPONS_VALIDATE,
    Permission.REVIEWS_READ,
    Permission.NOTIFICATIONS_READ,
    // Product Display
    Permission.PRODUCT_DISPLAY_READ,
    Permission.PRODUCT_DISPLAY_MANAGE,
  ],

  [Role.DELIVERY_AGENT]: [
    Permission.DELIVERY_READ_OWN,
    Permission.DELIVERY_UPDATE,
    Permission.TRACKING_UPDATE,
    Permission.ORDERS_READ,
    Permission.NOTIFICATIONS_READ,
  ],

  [Role.USER]: [
    Permission.PRODUCTS_READ,
    Permission.CATEGORIES_READ,
    Permission.ORDERS_CREATE,
    Permission.ORDERS_READ_OWN,
    Permission.ORDERS_CANCEL,
    Permission.PAYMENTS_INITIATE,
    Permission.TRACKING_READ,
    Permission.COUPONS_VALIDATE,
    Permission.REVIEWS_CREATE,
    Permission.REVIEWS_READ,
    Permission.REVIEWS_UPDATE_OWN,
    Permission.NOTIFICATIONS_READ,
  ],
};
