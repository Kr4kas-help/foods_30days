import { neon } from '@neondatabase/serverless';

const ACTIVE_STORES = new Set(['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']);

function params(req) {
  return new URL(req.url, 'http://localhost').searchParams;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  if (!process.env.DATABASE_URL) {
    res.status(503).json({ error: 'catalog_unavailable' });
    return;
  }

  const query = params(req);
  const storeId = (query.get('store') || '').trim().toLowerCase() || null;
  if (storeId && !ACTIVE_STORES.has(storeId)) {
    res.status(400).json({ error: 'unknown_store', stores: [...ACTIVE_STORES] });
    return;
  }
  const search = (query.get('q') || '').trim().slice(0, 100);
  const limitRaw = Number.parseInt(query.get('limit') || '60', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, limitRaw)) : 60;
  const like = `%${search}%`;

  try {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await sql`
      SELECT
        p.id,
        p.legacy_id,
        p.name,
        p.canonical_unit,
        p.legacy_unit,
        p.emoji,
        p.image_url,
        c.id AS category_id,
        c.name AS category,
        COUNT(sp.id)::int AS store_product_count,
        COALESCE(
          json_agg(
            json_build_object(
              'id', sp.id,
              'store_chain_id', sp.store_chain_id,
              'external_id', sp.external_id,
              'gtin', sp.gtin,
              'brand', sp.brand,
              'display_name', sp.display_name,
              'package_quantity', sp.package_quantity,
              'package_unit', sp.package_unit,
              'image_url', sp.image_url,
              'product_url', sp.product_url,
              'last_seen_at', sp.last_seen_at,
              'price', po.price_amount,
              'old_price', po.old_price_amount,
              'price_type', po.price_type,
              'availability', po.availability,
              'observed_at', po.observed_at,
              'valid_until', po.valid_until,
              'source_type', po.source_type,
              'attributes', sp.attributes
            ) ORDER BY sp.store_chain_id
          ) FILTER (WHERE sp.id IS NOT NULL),
          '[]'::json
        ) AS store_products,
        COALESCE((
          SELECT json_agg(
            json_build_object(
              'id', alt.id,
              'store_chain_id', alt.store_chain_id,
              'store_name', alt_chain.name,
              'external_id', alt.external_id,
              'gtin', alt.gtin,
              'brand', alt.brand,
              'display_name', alt.display_name,
              'package_quantity', alt.package_quantity,
              'package_unit', alt.package_unit,
              'image_url', alt.image_url,
              'product_url', alt.product_url,
              'availability', alt_price.availability,
              'price', alt_price.price_amount,
              'old_price', alt_price.old_price_amount,
              'price_type', alt_price.price_type,
              'observed_at', alt_price.observed_at,
              'valid_until', alt_price.valid_until,
              'source_type', alt_price.source_type,
              'attributes', alt.attributes
            ) ORDER BY (alt_price.availability = 'in_stock') DESC NULLS LAST, alt_chain.sort_order, alt.display_name
          )
          FROM public.store_products alt
          JOIN public.store_chains alt_chain ON alt_chain.id = alt.store_chain_id AND alt_chain.is_enabled = TRUE
          LEFT JOIN LATERAL (
            SELECT price_amount, old_price_amount, price_type, availability, observed_at, valid_until, source_type
            FROM public.price_observations
            WHERE store_product_id = alt.id
            ORDER BY observed_at DESC
            LIMIT 1
          ) alt_price ON TRUE
          WHERE alt.product_id = p.id
            AND alt.is_active = TRUE
            AND (${storeId}::text IS NULL OR alt.store_chain_id <> ${storeId})
        ), '[]'::json) AS alternatives
      FROM public.products p
      LEFT JOIN public.product_categories c ON c.id = p.category_id
      LEFT JOIN public.store_products sp
        ON sp.product_id = p.id
       AND sp.is_active = TRUE
       AND sp.store_chain_id IN (
         SELECT id FROM public.store_chains
         WHERE is_enabled = TRUE
           AND (${storeId}::text IS NULL OR id = ${storeId})
       )
      LEFT JOIN LATERAL (
        SELECT price_amount, old_price_amount, price_type, availability, observed_at, valid_until, source_type
        FROM public.price_observations
        WHERE store_product_id = sp.id
        ORDER BY observed_at DESC
        LIMIT 1
      ) po ON TRUE
      WHERE p.is_active = TRUE
        AND (
          ${search}::text = ''
          OR p.name ILIKE ${like}
          OR COALESCE(p.legacy_id, '') ILIKE ${like}
          OR EXISTS (
            SELECT 1
            FROM public.store_products search_sku
            JOIN public.store_chains search_chain ON search_chain.id = search_sku.store_chain_id AND search_chain.is_enabled = TRUE
            WHERE search_sku.product_id = p.id
              AND search_sku.is_active = TRUE
              AND (search_sku.display_name ILIKE ${like} OR COALESCE(search_sku.brand, '') ILIKE ${like})
          )
        )
      GROUP BY p.id, c.id, c.name, c.sort_order
      ORDER BY c.sort_order NULLS LAST, p.name
      LIMIT ${limit}
    `;

    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
    res.status(200).json({
      store: storeId,
      query: search,
      count: rows.length,
      items: rows,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error('catalog API:', error);
    res.status(500).json({ error: 'catalog_request_failed' });
  }
}
