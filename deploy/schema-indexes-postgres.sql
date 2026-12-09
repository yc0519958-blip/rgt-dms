-- Optional PostgreSQL index upgrades for ~2M product rows
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_products_title_trgm ON products USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_sku_trgm ON products USING gin (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_platform_status ON products (platform, status);
CREATE INDEX IF NOT EXISTS idx_raw_platform_status ON raw_products (platform, status);
