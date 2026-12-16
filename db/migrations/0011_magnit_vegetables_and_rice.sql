-- Additional Magnit SKUs for onions, carrots, beetroot, tomatoes and rice at selected branch 992301.
-- Every card has an official product page image and an expiring verified price observation.
BEGIN;
INSERT INTO public.store_products (product_id, store_chain_id, external_id, gtin, brand, display_name, package_quantity, package_unit, image_url, product_url, is_active, last_seen_at, attributes)
VALUES
  ('93230bc6-a9de-4cf5-aa19-43cfc50bb065', 'magnit', '9072651204', NULL, 'Разные производители', 'Лук репчатый, 700 г', 700, 'g', 'https://images-foodtech.magnit.ru/5sroHIdWLxDlUpKzfHIr7_aGEUG6v76Xzx75qpTQmNY/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/9072651204/image/9e5a061f641a4f5bfeee889b861e5dc4.jpeg%40webp', 'https://magnit.ru/product/9072651204-luk_repchatyy?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":700}'::jsonb),
  ('6129b9ed-e17c-458f-bb1a-8387ebcec951', 'magnit', '9072651201', NULL, 'Разные производители', 'Морковь, 700 г', 700, 'g', 'https://images-foodtech.magnit.ru/fRejBuuMjCtuGBwDgM-QWlgFgVG_szPzsex46_BFzrI/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/9072651201/image/2d395194dcf2013cf26330168cc98dd5.jpeg%40webp', 'https://magnit.ru/product/9072651201-morkov?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":700}'::jsonb),
  ('c80d6eb2-252a-47fa-86f8-8bf11b970ad8', 'magnit', '3412070011', NULL, 'Разные производители', 'Свёкла, 600 г', 600, 'g', 'https://images-foodtech.magnit.ru/SR5X9tWQMYOOMd4Lw97_kICraLIjSC3DwFuFHg42rEI/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/3412070011/image/81646e34f23cd4ecb661862fcf4dd913.jpeg%40webp', 'https://magnit.ru/product/3412070011-svekla?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":600}'::jsonb),
  ('fe99eb29-a04b-435e-ad71-13b26116afc8', 'magnit', '3412070012', NULL, 'Зелёная линия', 'Томаты, 500 г', 500, 'g', 'https://images-foodtech.magnit.ru/mtDIy4iVfYFtdFrdBX75zsLkojTjpK0bcfLlOD7t-dM/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/pim/goods/3412070012/image/370db6de25ef4c0e1ab63c0abb35835b.jpeg%40webp', 'https://magnit.ru/product/3412070012-tomaty?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":500}'::jsonb),
  ('7fd71fde-0e56-4915-88d0-118d47fe5de8', 'magnit', '2400008529', NULL, 'Националь', 'Рис Краснодарский белый круглозёрный Националь, 900 г', 900, 'g', 'https://images-foodtech.magnit.ru/I4H-FKEnnBYGBwe7kVQtodxcICatbDX3Zi8nclHivOE/rs%3Afit%3A1600%3A1600/plain/s3%3A/img-dostavka/catalog/uf/b89/b890974d7cb8c4e65e1054a3888eacfe/04eae41351a5a7329c380540bf745ea2.jpeg%40webp', 'https://magnit.ru/product/2400008529-ris_kruglozernyy_natsional_krasnodarskiy_900g?catalogType=3&shopCode=992301&shopType=dostavka', TRUE, now(), '{"source_type":"first_party_catalog","source_id_type":"magnit_article","verified_at":"2026-12-16","catalog_availability":"in_stock","availability_scope":"magnit_store_992301","package_weight_g":900}'::jsonb)
ON CONFLICT (store_chain_id, external_id) WHERE store_location_id IS NULL AND external_id IS NOT NULL
DO UPDATE SET product_id = EXCLUDED.product_id, gtin = EXCLUDED.gtin, brand = EXCLUDED.brand, display_name = EXCLUDED.display_name, package_quantity = EXCLUDED.package_quantity, package_unit = EXCLUDED.package_unit, image_url = EXCLUDED.image_url, product_url = EXCLUDED.product_url, is_active = TRUE, last_seen_at = now(), attributes = EXCLUDED.attributes, updated_at = now();

INSERT INTO public.price_observations (store_product_id, store_location_id, price_amount, old_price_amount, currency, price_type, availability, source_type, source_reference, observed_at, valid_until)
SELECT sp.id, NULL, price_data.price_amount, price_data.old_price_amount, 'RUB', price_data.price_type, 'in_stock', 'official_import', sp.product_url, now(), now() + interval '12 hours'
FROM public.store_products sp
JOIN (VALUES
  ('9072651204', 34.57::numeric, NULL, 'regular'::text),
  ('9072651201', 23.79::numeric, NULL, 'regular'::text),
  ('3412070011', 29.99::numeric, NULL, 'regular'::text),
  ('3412070012', 126.99::numeric, 165.24::numeric, 'promo'::text),
  ('2400008529', 169.99::numeric, NULL, 'regular'::text)
) AS price_data(external_id, price_amount, old_price_amount, price_type)
  ON price_data.external_id = sp.external_id
WHERE sp.store_chain_id = 'magnit'
  AND NOT EXISTS (
    SELECT 1 FROM public.price_observations po
    WHERE po.store_product_id = sp.id AND po.source_type = 'official_import'
      AND po.observed_at > now() - interval '12 hours'
  );

INSERT INTO public.schema_migrations (version, description)
VALUES ('0011_magnit_vegetables_and_rice', 'Add official onion, carrot, beet, tomato and rice SKUs with short-lived prices at Krasnodar branch')
ON CONFLICT (version) DO NOTHING;
COMMIT;
