BEGIN;

-- Keep legacy chain rows for existing foreign keys and historical plans,
-- but make only the six agreed chains selectable in the application.
UPDATE public.store_chains
SET is_enabled = id IN ('magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik'),
    sort_order = CASE id
      WHEN 'magnit' THEN 1
      WHEN 'pyaterochka' THEN 2
      WHEN 'perekrestok' THEN 3
      WHEN 'lenta' THEN 4
      WHEN 'auchan' THEN 5
      WHEN 'chizhik' THEN 6
      ELSE sort_order
    END,
    updated_at = now();

UPDATE public.store_chains
SET brand_color = CASE id
      WHEN 'magnit' THEN '#E3122B'
      WHEN 'pyaterochka' THEN '#F36C21'
      WHEN 'perekrestok' THEN '#E4002B'
      WHEN 'lenta' THEN '#ED1C24'
      WHEN 'auchan' THEN '#E2001A'
      WHEN 'chizhik' THEN '#1AA3A3'
    END,
    website_url = CASE id
      WHEN 'magnit' THEN 'https://magnit.ru'
      WHEN 'pyaterochka' THEN 'https://5ka.ru'
      WHEN 'perekrestok' THEN 'https://www.perekrestok.ru'
      WHEN 'lenta' THEN 'https://lenta.com'
      WHEN 'auchan' THEN 'https://www.auchan.ru'
      WHEN 'chizhik' THEN 'https://chizhik.club'
    END,
    price_support_status = CASE id
      WHEN 'magnit' THEN 'partial'
      ELSE 'model_only'
    END,
    updated_at = now()
WHERE id IN ('magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik');

INSERT INTO public.schema_migrations (version, description)
VALUES ('0003_six_store_chains', 'Enable the six agreed store chains and add official site metadata')
ON CONFLICT (version) DO NOTHING;

COMMIT;
