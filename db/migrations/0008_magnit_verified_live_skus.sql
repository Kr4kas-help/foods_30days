-- Additional exact Magnit product cards for the live price feed bound to store code 992301.
-- Prices are loaded dynamically from the official Magnit search API and are not stored as permanent snapshots.
BEGIN;
INSERT INTO public.store_products (product_id, store_chain_id, external_id, gtin, brand, display_name, package_quantity, package_unit, image_url, product_url, is_active, last_seen_at, attributes)
VALUES
  ('58106b37-578a-43ff-9ea2-1056fcbeac06', 'magnit', '1000143306', NULL, 'Домик в деревне', 'Молоко пастеризованное Домик в деревне 2,5%, 1,4 л', 1400, 'ml', 'https://images-foodtech.magnit.ru/nurbxKXmPdUIomoW4dYyjhgUzlYduwjrHjvVq6MlutA/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/1000143306/image/531e667df78dbd29dcee9bf53410ba5f.jpeg%40webp', 'https://magnit.ru/product/1000143306-domik_v_derevne_moloko_past_2_5_1_4l_pl_but_vbd_6?catalogType=3&shopCode=992301&shopType=6', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","fat_percent":2.5,"pasteurized":true}'::jsonb),
  ('60e9a818-5ff9-4bc3-b6fc-5a46b2d71c0f', 'magnit', '1000567215', NULL, 'Тульская', 'Яйцо куриное Тульская С1, 10 шт', 10, 'pcs', 'https://images-foodtech.magnit.ru/-UDYq67u_5R8uoG5jIz9rjQMId2pPVb3ZsdzgDv94jU/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/uf/126/126ef69bc87aeaff4bd2cda38eeb14a4/2a5c7e8e8aadf276a1e87a10a38f580d.jpeg%40webp', 'https://magnit.ru/product/1000567215-tulskaya_yaytso_kurinoe_s1_10_sht_boks?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","grade":"С1","pack_count":10,"net_weight_g":600}'::jsonb),
  ('3e871f9d-f552-4cf2-be99-5b635dd39d4d', 'magnit', '1000233462', NULL, 'Разные производители', 'Филе цыплёнка-бройлера, 1 кг', 1000, 'g', 'https://images-foodtech.magnit.ru/vUSHgxGEqaxtMX3b_4ZaIiEHu7DnWUWSpQSOb9TajOU/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/1000233462/image/4be2710afabd162c0de2d99cdf6b472c.jpeg%40webp', 'https://magnit.ru/product/1000233462-file_tsb_okhl_lotok_1_kg_v_lotok_ooo_soyuzptitseprom_5?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","cut":"breast","storage":"chilled","supplier":"разные производители"}'::jsonb)
ON CONFLICT (store_chain_id, external_id) WHERE store_location_id IS NULL AND external_id IS NOT NULL
DO UPDATE SET product_id = EXCLUDED.product_id, gtin = EXCLUDED.gtin, brand = EXCLUDED.brand, display_name = EXCLUDED.display_name, package_quantity = EXCLUDED.package_quantity, package_unit = EXCLUDED.package_unit, image_url = EXCLUDED.image_url, product_url = EXCLUDED.product_url, is_active = TRUE, last_seen_at = now(), attributes = EXCLUDED.attributes, updated_at = now();

UPDATE public.store_products
SET attributes = attributes || '{"catalog_availability":"out_of_stock","availability_scope":"magnit_store_992301","availability_checked_at":"2026-12-16"}'::jsonb,
    updated_at = now()
WHERE store_chain_id = 'magnit' AND external_id = '1999900058';

INSERT INTO public.schema_migrations (version, description)
VALUES ('0008_magnit_verified_live_skus', 'Add exact Magnit milk, egg and raw chicken SKU cards for live price matching')
ON CONFLICT (version) DO NOTHING;
COMMIT;
