-- Additional exact Magnit SKU cards from the selected Krasnodar delivery store 992301.
-- Package prices are short-lived official page observations and expire after 12 hours.
BEGIN;
INSERT INTO public.store_products (product_id, store_chain_id, external_id, gtin, brand, display_name, package_quantity, package_unit, image_url, product_url, is_active, last_seen_at, attributes)
VALUES
  ('26695708-64d0-4f6a-961a-3a321b8c397e', 'magnit', '9072651210', NULL, 'Разные сорта', 'Картофель, 2 кг', 2000, 'g', 'https://images-foodtech.magnit.ru/IR0JEq0w08VLH798j8pFHaH4Qm6QAWmQELga349NePY/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/9072651210/image/d62a2e839d84ab0f609f50ab7c91fc6a.jpeg%40webp', 'https://magnit.ru/product/9072651210-kartofel_1kg?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":2000}'::jsonb),
  ('6b79bd3d-3b44-45eb-a83a-56e5c869858d', 'magnit', '3152910002', NULL, 'Разные производители', 'Крупа гречневая первого сорта, 800 г', 800, 'g', 'https://images-foodtech.magnit.ru/jpeQFm3fdwNEn1OG7HzzPFgQQXvRKuEKYB7Ap9HGWy0/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/uf/9a7/9a763a0733f0b89cc22d86f3912af360/1483f8afe9311692b083f3adca98cd2b.jpeg%40webp', 'https://magnit.ru/product/3152910002-krupa_grechnevaya_1_sort_fasovannaya_800g?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":800}'::jsonb),
  ('94d8485d-0f61-4cb1-ac9d-956f27a1ebca', 'magnit', '9072651501', NULL, 'Разные производители', 'Бананы, 1 кг', 1000, 'g', 'https://images-foodtech.magnit.ru/sFpbAywA4nShph-kvIsnoJtVIUOuY_E30XNCKHV1QsA/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/9072651501/image/c7a3ab766489eef72db9699cac8debb0.jpeg%40webp', 'https://magnit.ru/product/9072651501-banany?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":1000}'::jsonb)
ON CONFLICT (store_chain_id, external_id) WHERE store_location_id IS NULL AND external_id IS NOT NULL
DO UPDATE SET product_id = EXCLUDED.product_id, gtin = EXCLUDED.gtin, brand = EXCLUDED.brand, display_name = EXCLUDED.display_name, package_quantity = EXCLUDED.package_quantity, package_unit = EXCLUDED.package_unit, image_url = EXCLUDED.image_url, product_url = EXCLUDED.product_url, is_active = TRUE, last_seen_at = now(), attributes = EXCLUDED.attributes, updated_at = now();

INSERT INTO public.price_observations (store_product_id, store_location_id, price_amount, old_price_amount, currency, price_type, availability, source_type, source_reference, observed_at, valid_until)
SELECT sp.id, NULL, price_data.price_amount, price_data.old_price_amount, 'RUB', price_data.price_type, 'in_stock', 'official_import', sp.product_url, now(), now() + interval '12 hours'
FROM public.store_products sp
JOIN (VALUES
  ('9072651210', 99.98::numeric, NULL::numeric, 'regular'::text),
  ('3152910002', 69.99::numeric, NULL::numeric, 'regular'::text),
  ('9072651501', 159.99::numeric, 199.99::numeric, 'promo'::text)
) AS price_data(external_id, price_amount, old_price_amount, price_type)
  ON price_data.external_id = sp.external_id
WHERE sp.store_chain_id = 'magnit'
  AND NOT EXISTS (
    SELECT 1 FROM public.price_observations po
    WHERE po.store_product_id = sp.id AND po.source_type = 'official_import'
      AND po.observed_at > now() - interval '12 hours'
  );

INSERT INTO public.schema_migrations (version, description)
VALUES ('0010_magnit_fresh_produce_and_grains', 'Add official Magnit potato, buckwheat and banana SKU cards with 12-hour price observations')
ON CONFLICT (version) DO NOTHING;
COMMIT;
