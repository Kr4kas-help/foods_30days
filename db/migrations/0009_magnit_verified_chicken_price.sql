-- Latest verified official price for Magnit's exact raw chicken fillet SKU at the selected Krasnodar branch.
-- This is a short-lived imported observation, not a permanent list price.
BEGIN;
INSERT INTO public.price_observations (store_product_id, store_location_id, price_amount, old_price_amount, currency, price_type, availability, source_type, source_reference, observed_at, valid_until)
SELECT sp.id, NULL, 484.99, 579.99, 'RUB', 'promo', 'in_stock', 'official_import',
'https://magnit.ru/product/1000233462-file_tsb_okhl_lotok_1_kg_v_lotok_ooo_soyuzptitseprom_5?catalogType=3&shopCode=992301&shopType=dostavka',
now(), now() + interval '12 hours'
FROM public.store_products sp
WHERE sp.store_chain_id = 'magnit' AND sp.external_id = '1000233462'
  AND NOT EXISTS (
    SELECT 1 FROM public.price_observations po
    WHERE po.store_product_id = sp.id AND po.source_type = 'official_import'
      AND po.source_reference = 'https://magnit.ru/product/1000233462-file_tsb_okhl_lotok_1_kg_v_lotok_ooo_soyuzptitseprom_5?catalogType=3&shopCode=992301&shopType=dostavka'
      AND po.observed_at > now() - interval '12 hours'
  );

INSERT INTO public.schema_migrations (version, description)
VALUES ('0009_magnit_verified_chicken_price', 'Import current official price observation for exact 1 kg chicken fillet SKU at Krasnodar branch')
ON CONFLICT (version) DO NOTHING;
COMMIT;
