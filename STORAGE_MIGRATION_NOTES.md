# Storage Migration Discovery Notes

## 1. Storage Decision Logic Locations

Here is where the storage decision logic currently lives for each module:

*   **product-images**:
    *   **Logic**: Hardcoded inline, checking `process.env.IMAGE_STORAGE === 'CLOUD'`.
    *   **File**: `src/product-images/product-images.service.ts`
    *   **Lines**: ~53-76 (`uploadImage` method)
*   **categories**:
    *   **Logic**: Delegates to the shared `ImageStorageService`.
    *   **File**: `src/categories/categories.service.ts` -> `src/common/services/image-storage.service.ts`
    *   **Lines**: `categories.service.ts` line 1021; `image-storage.service.ts` lines 87-112.
*   **collections**:
    *   **Logic**: *Discrepancy!* It completely ignores `process.env.IMAGE_STORAGE` and `ImageStorageService`. It directly assigns `file.buffer` to `image_data` and hardcodes a fake `image_url` (`/collections/${id}/image`).
    *   **File**: `src/collections/collections.service.ts`
    *   **Lines**: ~370-398 (`uploadImage` method)
*   **promo-banners**:
    *   **Logic**: Delegates to the shared `ImageStorageService`.
    *   **File**: `src/promo-banners/promo-banners.service.ts` -> `src/common/services/image-storage.service.ts`
    *   **Lines**: `promo-banners.service.ts` lines 83, 171, 234.

## 2. Discrepancies Found

1.  **Collections Module Rogue Logic**: `collections.service.ts` does not follow the standard pattern. It bypasses `ImageStorageService` and `IMAGE_STORAGE` environment variable checks, always writing binary data to the DB directly.
2.  **Property Naming in Entities**: While DB column names are consistently snake_case (`image_data`, `image_url`), the `category-image.entity.ts` uses camelCase for TypeScript properties (e.g., `imageData`, `imageUrl` mapped via `@Column({ name: 'image_data' })`). Other entities like `promo-banner.entity.ts` and `product-image.entity.ts` use snake_case for the TypeScript properties themselves.
3.  **Missing Global Strategy**: The `ImageStorageService` exists but isn't uniformly adopted (`product-images` uses duplicate inline logic, and `collections` ignores it entirely).

## 3. Entity Columns

Here are the exact current entity columns related to images:

*   **product_images** (`src/product-images/entities/product-image.entity.ts`):
    *   `image_data` (type: 'bytea', nullable: true)
    *   `image_url` (type: string, nullable: true)
    *   `mime_type` (type: string)
*   **category_images** (`src/categories/entities/category-image.entity.ts`):
    *   `imageData` (name: 'image_data', type: 'bytea', nullable: true)
    *   `imageUrl` (name: 'image_url', length: 500, nullable: true)
    *   `mimeType` (name: 'mime_type', length: 100, default: 'image/jpeg')
    *   `fileSize` (name: 'file_size', type: 'integer', default: 0)
*   **collections** (`src/collections/entities/collection.entity.ts`):
    *   `image_url` (type: 'varchar', length: 500, nullable: true)
    *   `image_data` (type: 'bytea', nullable: true)
    *   `mime_type` (type: 'varchar', length: 100, nullable: true)
*   **promo_banners** (`src/promo-banners/entities/promo-banner.entity.ts`):
    *   `image_data` (type: 'bytea', nullable: true)
    *   `image_url` (type: 'varchar', length: 500, nullable: true)
    *   `mime_type` (type: 'varchar', length: 50, nullable: true)
    *   `file_size` (type: 'int', nullable: true)
    *   `original_filename` (type: 'varchar', length: 255, nullable: true)

## 4. App Module & Event Emitter Pattern

*   **Module Registration**: All features are registered normally in the `imports` array of `app.module.ts` alongside `@nestjs/event-emitter` (`EventEmitterModule.forRoot()`).
*   **EventEmitter2 Pattern**: Highly utilized across the codebase (e.g., `orders`, `inventory`, `products`, `categories`). Services inject `private readonly eventEmitter: EventEmitter2` and dispatch events using `this.eventEmitter.emit('domain.action', { payload })` (e.g., `'order.created'`, `'category.deleted'`).
*   **Auth/Guards Pattern**: Code uses a global `JwtAuthGuard`. The `@Public()` decorator in `src/common/decorators/public.decorator.ts` is used to bypass it. `@Roles()` handles authorization, and `@CurrentUser()` extracts user data from requests.

## 5. Investigation of Existing `ImageStorageService`

### 1. Existing Abstraction Capabilities & S3 Support
* **Capabilities**: `ImageStorageService` implements `uploadImage(file)` and `deleteImage(imageUrl)`. It does **not** implement any download or stream serving abstraction.
* **Cloud/S3 Support**: **No real Cloud/S3 support exists.** While it checks `IMAGE_STORAGE === 'CLOUD'`, its internal `uploadToCloud` method is a mock placeholder returning a hardcoded dummy string (`https://cdn.minmart.com/banners/...`), and `deleteFromCloud` is an empty no-op method (`return;`). Functionally, it only handles DB bytea storage.

### 2. Interface Reusability vs. Deprecation Recommendation
* **Interface Coupling**: Its return type (`ImageStorageResult`) forces the consumer to handle dual returns: `{ image_data: Buffer | null, image_url: string | null }`. This leaks binary bytea handling directly to caller domain services (`CategoriesService`, `PromoBannersService`), requiring them to manually assign bytea buffers to TypeORM entity fields.
* **Recommendation**: **Deprecate `ImageStorageService` entirely** and replace all call sites with the new `StorageService` / `StorageProvider` pattern. A clean provider abstraction should hide storage details (e.g., local disk vs S3 vs DB driver) and return a consistent file reference/metadata rather than exposing raw bytea buffers for callers to store.

### 3. Complete List of `ImageStorageService` Call Sites Across `src/`
1. `src/categories/categories.module.ts` (Import & provider registration, lines 8, 13)
2. `src/categories/categories.service.ts` (Constructor injection line 29, `uploadImage` invocation line 1021)
3. `src/promo-banners/promo-banners.module.ts` (Import & provider registration, lines 9, 16)
4. `src/promo-banners/promo-banners.service.ts` (Constructor injection line 38, `deleteImage` line 168, `uploadImage` lines 83, 171, 234)
5. `src/common/services/image-storage.service.ts` (Service declaration site)
