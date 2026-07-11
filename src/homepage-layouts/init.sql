-- 1. Create table if not exists
CREATE TABLE IF NOT EXISTS "homepage_layout_configs" (
  "id"              SERIAL PRIMARY KEY,
  "placement_zone"  VARCHAR(30) UNIQUE NOT NULL,
  "layout_type"     VARCHAR(30) NOT NULL DEFAULT 'carousel',
  "settings"        JSONB,
  "is_active"       BOOLEAN NOT NULL DEFAULT true,
  "updated_by"      INTEGER,
  "created_at"      TIMESTAMP NOT NULL DEFAULT NOW(),
  "updated_at"      TIMESTAMP NOT NULL DEFAULT NOW(),

  -- Foreign Key Constraint
  CONSTRAINT "FK_homepage_layouts_updated_by"
    FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL,

  -- Check Constraints
  CONSTRAINT "CHK_homepage_layouts_zone"
    CHECK ("placement_zone" IN ('HERO_TOP', 'HERO_BOTTOM', 'MID_PAGE', 'BOTTOM', 'SIDEBAR')),

  CONSTRAINT "CHK_homepage_layouts_type"
    CHECK ("layout_type" IN ('carousel', 'single', 'grid', 'hero_side', 'two_column', 'hero_cards', 'split', 'strip'))
);

-- 2. Create index if not exists
CREATE INDEX IF NOT EXISTS "IDX_homepage_layouts_active" ON "homepage_layout_configs" ("is_active");

-- 3. Seed Default Layouts (Only if table is empty)
INSERT INTO "homepage_layout_configs" ("placement_zone", "layout_type", "settings")
SELECT 'HERO_TOP', 'carousel', '{"auto_play": true, "transition_speed": 5000, "animation_type": "slide", "gap": "none", "border_radius": "rounded-2xl"}'
WHERE NOT EXISTS (SELECT 1 FROM "homepage_layout_configs" WHERE "placement_zone" = 'HERO_TOP');

INSERT INTO "homepage_layout_configs" ("placement_zone", "layout_type", "settings")
SELECT 'HERO_BOTTOM', 'carousel', '{"auto_play": true, "transition_speed": 5000, "animation_type": "slide", "gap": "none", "border_radius": "rounded-2xl"}'
WHERE NOT EXISTS (SELECT 1 FROM "homepage_layout_configs" WHERE "placement_zone" = 'HERO_BOTTOM');

INSERT INTO "homepage_layout_configs" ("placement_zone", "layout_type", "settings")
SELECT 'MID_PAGE', 'two_column', '{"gap": "medium", "border_radius": "rounded-xl"}'
WHERE NOT EXISTS (SELECT 1 FROM "homepage_layout_configs" WHERE "placement_zone" = 'MID_PAGE');

INSERT INTO "homepage_layout_configs" ("placement_zone", "layout_type", "settings")
SELECT 'BOTTOM', 'single', '{"gap": "none", "border_radius": "none"}'
WHERE NOT EXISTS (SELECT 1 FROM "homepage_layout_configs" WHERE "placement_zone" = 'BOTTOM');
