import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('core application and account files are present', () => {
  for (const file of [
    'public/index.html',
    'public/app.js',
    'public/styles.css',
    'public/engine/legkost_engine.js',
    'public/engine/legkost_engine_bg.wasm',
    'api/prices.js',
    'api/account.js',
    'src/auth-client.js',
    'src/lib.rs',
    'src/engine.rs',
    'src/data.rs',
    'src/model.rs',
    'vercel.json',
    'db/migrations/0001_app_schema.sql',
    'db/migrations/0002_user_app_state.sql',
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), 'Missing required file: ' + file);
  }
});

test('static app shell references its frontend assets in the correct order', () => {
  const html = read('public/index.html');
  assert.match(html, /<html lang="ru">/);
  assert.match(html, /href="\/styles\.css"/);
  assert.ok(html.indexOf('/runtime-config.js') < html.indexOf('/app.js'));
  assert.match(html, /src="\/app\.js"/);
});

test('Vercel build output matches the static frontend directory', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.equal(config.outputDirectory, 'public');
  assert.equal(config.buildCommand, 'node scripts/build.mjs');
  assert.equal(config.functions['api/account.js'].maxDuration, 10);
});

test('build script prepares browser auth config and checks JavaScript syntax', () => {
  const build = read('scripts/build.mjs');
  assert.match(build, /NEON_AUTH_BASE_URL/);
  assert.match(build, /src\/auth-client\.js/);
  assert.match(build, /node --check public\/app\.js && node --check api\/account\.js/);
  assert.match(build, /LEGKOST_PREBUILT/);
});

test('package has serverless database, JWT and browser auth dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.type, 'module');
  assert.ok(Number.parseInt(pkg.engines.node.replace(/\D/g, ''), 10) >= 20);
  assert.ok(pkg.dependencies['@neondatabase/serverless']);
  assert.ok(pkg.dependencies['@neon/auth']);
  assert.ok(pkg.dependencies.jose);
});

test('environment example lists configuration names but no live credentials', () => {
  const example = read('.env.example');
  assert.match(example, /^DATABASE_URL=$/m);
  assert.match(example, /^NEON_AUTH_BASE_URL=$/m);
  assert.match(example, /^NEON_AUTH_JWKS_URL=$/m);
  assert.doesNotMatch(example, /postgres:\/\/[^\s]+/i);
});

test('initial database migration contains the application domain tables', () => {
  const migration = read('db/migrations/0001_app_schema.sql');
  const tables = migration.match(/CREATE TABLE IF NOT EXISTS public\.[a-z_]+/g) || [];
  assert.equal(tables.length, 19, 'Expected 19 application tables');
  for (const table of [
    'public.store_chains',
    'public.store_locations',
    'public.product_categories',
    'public.products',
    'public.store_products',
    'public.price_observations',
    'public.recipes',
    'public.recipe_ingredients',
    'public.recipe_steps',
    'public.user_profiles',
    'public.user_preferences',
    'public.pantry_items',
    'public.weekly_plans',
    'public.planned_meals',
    'public.shopping_lists',
    'public.shopping_list_items',
    'public.subscription_plans',
    'public.user_subscriptions',
    'public.schema_migrations',
  ]) {
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS ' + table), 'Missing ' + table);
  }
  assert.match(migration, /REFERENCES neon_auth\."user"\(id\) ON DELETE CASCADE/);
  assert.match(migration, /'plus_monthly'.*29900/s);
  assert.match(migration, /'plus_monthly'.*7/s);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|SCHEMA)\b/i);
  assert.match(migration, /ON CONFLICT \(id\) DO NOTHING/);
});

test('second migration creates a safe per-user cloud state snapshot', () => {
  const migration = read('db/migrations/0002_user_app_state.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.user_app_state/);
  assert.match(migration, /user_id uuid PRIMARY KEY REFERENCES public\.user_profiles\(user_id\) ON DELETE CASCADE/);
  assert.match(migration, /state jsonb NOT NULL DEFAULT '\{\}'::jsonb/);
  assert.match(migration, /CHECK \(jsonb_typeof\(state\) = 'object'\)/);
  assert.match(migration, /'0002_user_app_state'/);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|SCHEMA)\b/i);
});

test('account API validates Neon Auth JWT and derives user identity from its subject', () => {
  const api = read('api/account.js');
  assert.match(api, /createRemoteJWKSet/);
  assert.match(api, /jwtVerify\(token, getJwks\(\)/);
  assert.match(api, /header\.startsWith\('Bearer '\)/);
  assert.match(api, /payload\.sub/);
  assert.doesNotMatch(api, /body\.user_id|body\.userId/);
  assert.match(api, /if \(!process\.env\.DATABASE_URL\)/);
});

test('account API exposes authenticated reads and transactional writes for normalized data', () => {
  const api = read('api/account.js');
  assert.match(api, /req\.method !== 'GET' && req\.method !== 'PUT'/);
  assert.match(api, /public\.user_profiles/);
  assert.match(api, /public\.user_preferences/);
  assert.match(api, /public\.user_app_state/);
  assert.match(api, /public\.pantry_items/);
  assert.match(api, /public\.weekly_plans/);
  assert.match(api, /public\.planned_meals/);
  assert.match(api, /public\.shopping_lists/);
  assert.match(api, /public\.shopping_list_items/);
  assert.match(api, /await sql\.transaction\(statements\)/);
  assert.match(api, /app_state_updated_at/);
  assert.match(api, /jsonb_to_recordset/);
  assert.match(api, /Состояние приложения слишком большое/);
});

test('frontend sync restores the cloud snapshot and serializes/retries writes', () => {
  const app = read('public/app.js');
  assert.match(app, /applyCloudAppState\(ACCOUNT_DATA\.app_state\)/);
  assert.match(app, /localStorage\.setItem\(LS_KEY/);
  assert.match(app, /ACCOUNT_SYNC_IN_FLIGHT/);
  assert.match(app, /ACCOUNT_SYNC_PENDING/);
  assert.match(app, /retryAccountSync/);
  assert.match(app, /Authorization/);
  assert.match(app, /pantry_items:/);
  assert.match(app, /weekly_plan:/);
  assert.match(app, /is_checked: !!CHECKED\[item\.product\]/);
});

test('database credentials are not referenced in browser code', () => {
  const app = read('public/app.js');
  const auth = read('src/auth-client.js');
  assert.doesNotMatch(app, /DATABASE_URL/);
  assert.doesNotMatch(auth, /DATABASE_URL/);
});

test('README reflects the current Neon-backed architecture', () => {
  const readme = read('README.md');
  assert.match(readme, /Neon Auth/);
  assert.match(readme, /user_app_state/);
  assert.match(readme, /0001_app_schema\.sql/);
  assert.match(readme, /0002_user_app_state\.sql/);
  assert.match(readme, /Node\.js 20/);
  assert.doesNotMatch(readme, /прикладная схема public пока отсутствует/i);
});

test('the engine exposes exactly the six agreed store chains in plan order', () => {
  const source = read('src/data.rs');
  const block = source.match(/pub fn stores\(\) -> Vec<Store> \{[\s\S]*?\n\}/)?.[0] || '';
  const ids = [...block.matchAll(/Store\s*\{\s*id:\s*"([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']);
});

test('restoring an account migrates retired store ids to Magnit', () => {
  const source = read('src/lib.rs');
  assert.match(source, /selected_store\.as_deref\(\)\.is_some_and/);
  assert.match(source, /app\.answers\.insert\("store"\.to_string\(\), "\\\"magnit\\\""\.to_string\(\)\)/);
});

test('the price API only exposes the six agreed chains and does not claim unverified live prices', () => {
  const api = read('api/prices.js');
  const block = api.match(/const STORES = \{([\s\S]*?)\n\};/)?.[1] || '';
  const ids = [...block.matchAll(/^  ([a-z]+): \{/gm)].map((match) => match[1]);
  assert.deepEqual(ids, ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']);
  for (const id of ['pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']) {
    assert.match(block, new RegExp(id + ': \\{[\\s\\S]*?live: false'));
  }
  assert.match(api, /const PROBE_HOSTS = new Set/);
});

test('database migration enables six chains and preserves legacy rows', () => {
  const migration = read('db/migrations/0003_six_store_chains.sql');
  assert.match(migration, /SET is_enabled = id IN \('magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik'\)/);
  assert.match(migration, /website_url = CASE id/);
  assert.match(migration, /price_support_status = CASE id/);
  assert.match(migration, /'0003_six_store_chains'/);
  assert.doesNotMatch(migration, /\bDELETE\b|\bDROP\s+(TABLE|SCHEMA)\b/i);
});

test('frontend hides retired chains from price comparisons and labels six networks', () => {
  const app = read('public/app.js');
  assert.match(app, /Товары и цены/);
  assert.match(app, /STORE_LIVE_PRICES/);
  assert.match(app, /nextPlan\.compare = nextPlan\.compare\.filter/);
  assert.doesNotMatch(app, /13 сетей/);
});

test('main branch source changes trigger a fresh Rust/WASM artifact commit', () => {
  const workflow = read('.github/workflows/engine.yml');
  assert.match(workflow, /branches:[\s\S]*- "main"/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.match(workflow, /GITHUB_REF_NAME/);
  assert.match(workflow, /cargo build --release --target wasm32-unknown-unknown/);
});
test('canonical catalog migration seeds 58 ingredient references without inventing store SKUs', () => {
  const migration = read('db/migrations/0004_canonical_product_registry.sql');
  const seed = migration.match(/INSERT INTO public\.products \([\s\S]*?\nON CONFLICT \(legacy_id\)/)?.[0] || '';
  const rows = [...seed.matchAll(/^  \('[a-z0-9]+',/gm)];
  assert.equal(rows.length, 58);
  assert.match(migration, /'0004_canonical_product_registry'/);
  assert.match(migration, /\"catalog_role\":\"canonical_ingredient\"/);
  assert.match(migration, /\"sku_verified\":false/);
  assert.match(migration, /UPDATE public\.recipe_ingredients/);
  assert.doesNotMatch(migration, /INSERT INTO public\.store_products|INSERT INTO public\.price_observations/);
});

test('catalog API is public read-only, parameterized and limited to six enabled stores', () => {
  const api = read('api/catalog.js');
  assert.match(api, /req\.method !== 'GET'/);
  assert.match(api, /const ACTIVE_STORES = new Set\(\['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik'\]\)/);
  assert.match(api, /json_agg/);
  assert.match(api, /public\.store_products/);
  assert.match(api, /public\.price_observations/);
  assert.match(api, /LIMIT \$\{limit\}/);
  assert.doesNotMatch(api, /req\.body|INSERT INTO|UPDATE public|DELETE FROM/);
});
test('canonical registry migration contains no semicolons inside comments or string literals', () => {
  const migration = read('db/migrations/0004_canonical_product_registry.sql');
  for (const [index, line] of migration.split('\n').entries()) {
    if (line.trim().startsWith('--')) assert.doesNotMatch(line, /;/, 'Semicolon in migration comment at line ' + (index + 1));
    if (line.includes('canonical_unit_note')) assert.doesNotMatch(line, /;/, 'Semicolon in SQL string at line ' + (index + 1));
  }
});
test('verified milk SKU migration adds one sourced product card for each of the six chains', () => {
  const migration = read('db/migrations/0005_verified_milk_skus.sql');
  const rows = migration.match(/\('58106b37-578a-43ff-9ea2-1056fcbeac06', '(magnit|pyaterochka|perekrestok|lenta|auchan|chizhik)'/g) || [];
  assert.equal(rows.length, 6);
  for (const id of ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']) assert.ok(rows.some((row) => row.includes("'" + id + "'")));
  assert.match(migration, /NULL, 'Агрокомплекс'/);
  assert.match(migration, /NULL, 'Село Зеленое'/);
  assert.match(migration, /NULL, 'Домик в деревне'/);
  assert.match(migration, /NULL, 'ЛЕНТА'/);
  assert.match(migration, /NULL, 'Каждый День'/);
  assert.match(migration, /NULL, 'Простоквашино'/);
  assert.match(migration, /'0005_verified_milk_skus'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations/);
});

test('retailer SKU sources are explicit and unknown barcodes remain null', () => {
  const migration = read('db/migrations/0005_verified_milk_skus.sql');
  assert.equal((migration.match(/, NULL, '[^']+',/g) || []).length >= 6, true);
  assert.match(migration, /first_party_catalog/);
  assert.match(migration, /partner_catalog/);
  assert.match(migration, /Kuper/);
  assert.match(migration, /catalog_availability/);
});
test('prices screen loads the selected store catalog and live prices as product cards', () => {
  const app = read('public/app.js');
  assert.match(app, /fetch\('\/api\/catalog\?store=/);
  assert.match(app, /fetch\('\/api\/prices\?/);
  assert.match(app, /function catalogSkuMarkup/);
  assert.match(app, /function catalogLiveOfferMarkup/);
  assert.match(app, /function catalogAlternativeMarkup/);
  assert.match(app, /catalogStoreProducts\(row\)/);
  assert.match(app, /Карточка товара есть, но цена ещё не подтверждена/);
  assert.match(app, /Карточка магазина/);
  assert.match(app, /Открыть товар/);
});

test('catalog API includes provenance metadata and does not add model prices', () => {
  const api = read('api/catalog.js');
  assert.match(api, /'attributes', sp\.attributes/);
  assert.match(api, /price_observations/);
  assert.doesNotMatch(api, /model_base_price/);
});
test('verified egg SKU migration contains six retailer references with one guarded inactive candidate', () => {
  const migration = read('db/migrations/0006_verified_egg_skus.sql');
  const rows = migration.match(/\('60e9a818-5ff9-4bc3-b6fc-5a46b2d71c0f', '(magnit|pyaterochka|perekrestok|lenta|auchan|chizhik)'/g) || [];
  assert.equal(rows.length, 6);
  for (const id of ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']) assert.ok(rows.some((row) => row.includes("'" + id + "'")));
  assert.match(migration, /'kuper:3a360ee'/);
  assert.match(migration, /'kuper:e8795b9'/);
  assert.match(migration, /\"catalog_availability\":\"unpriced_or_unavailable\"/);
  assert.match(migration, /FALSE, now\(\)/);
  assert.match(migration, /'0006_verified_egg_skus'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations/);
});
test('verified chicken SKU migration adds five sourced retailer cards with measured package weights', () => {
  const migration = read('db/migrations/0007_verified_chicken_skus.sql');
  const rows = migration.match(/\('3e871f9d-f552-4cf2-be99-5b635dd39d4d', '(magnit|pyaterochka|perekrestok|lenta|chizhik)'/g) || [];
  assert.equal(rows.length, 5);
  for (const id of ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'chizhik']) assert.ok(rows.some((row) => row.includes("'" + id + "'")));
  assert.match(migration, /'1999900058'/);
  assert.match(migration, /'3191300'/);
  assert.match(migration, /'4177148'/);
  assert.match(migration, /'300952'/);
  assert.match(migration, /'kuper:5769283'/);
  assert.match(migration, /'0007_verified_chicken_skus'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations/);
});
test('store selector renders a one-column list with local brand mark assets and full names', () => {
  const app = read('public/app.js');
  const css = read('public/styles.css');
  const selector = app.match(/function bodyStore\(def, cur\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(selector, /class="store-list"/);
  assert.match(selector, /\/logos\/\$\{o\.id\}\.svg/);
  assert.match(selector, /esc\(o\.label\)/);
  assert.doesNotMatch(selector, /grid grid--3/);
  assert.match(css, /\.store-list\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  assert.match(css, /\.store \.name\s*\{[^}]*white-space:\s*normal/s);
  for (const id of ['magnit', 'pyaterochka', 'perekrestok', 'lenta', 'auchan', 'chizhik']) {
    assert.ok(fs.existsSync(path.join(root, 'public', 'logos', id + '.svg')), 'Missing store logo: ' + id);
  }
});
test('catalog API returns same-product alternatives from other enabled store chains', () => {
  const api = read('api/catalog.js');
  assert.match(api, /AS alternatives/);
  assert.match(api, /'store_name', alt_chain\.name/);
  assert.match(api, /alt\.product_id = p\.id/);
  assert.match(api, /alt\.store_chain_id <> \$\{storeId\}/);
});

test('catalog cards show only observed or live prices and use a separate analog section', () => {
  const app = read('public/app.js');
  assert.match(app, /fetch\('\/api\/prices\?/);
  assert.match(app, /STORE_LIVE_PRICES/);
  assert.match(app, /catalogOfferMatchesSku/);
  assert.match(app, /catalogLiveOfferMarkup/);
  assert.match(app, /catalogAlternativeMarkup/);
  assert.match(app, /catalog-analogs/);
  assert.match(app, /Расчётная цена меню не выдаётся за цену на полке/);
  assert.doesNotMatch(app, /rub\(mine\.price\)/);
});

test('Magnit price lookup excludes prepared food when searching for raw chicken fillet', () => {
  const api = read('api/prices.js');
  assert.match(api, /Филе цыпленка-бройлера/);
  assert.match(api, /'огонёк', 'огонек', 'кулинар', 'готов'/);
  assert.match(api, /location: storeId === 'magnit' \? \{ city: 'Краснодар'/);
});

test('verified Magnit live SKU migration contains official cards and marks unavailable fillet separately', () => {
  const migration = read('db/migrations/0008_magnit_verified_live_skus.sql');
  assert.match(migration, /'1000143306'/);
  assert.match(migration, /'1000567215'/);
  assert.match(migration, /'1000233462'/);
  assert.match(migration, /catalog_availability/);
  assert.match(migration, /out_of_stock/);
  assert.match(migration, /'0008_magnit_verified_live_skus'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations/);
});
test('catalog API returns store-specific availability and keeps same-ingredient alternatives', () => {
  const api = read('api/catalog.js');
  assert.match(api, /AS alternatives/);
  assert.match(api, /alt\.product_id = p\.id/);
  assert.match(api, /alt\.store_chain_id <> \$\{storeId\}/);
  assert.match(api, /'store_name', alt_chain\.name/);
});

test('Magnit current prices are tied to the selected Krasnodar branch and raw chicken is filtered', () => {
  const api = read('api/prices.js');
  assert.match(api, /const MAGNIT_STORE = '992301'/);
  assert.match(api, /location: storeId === 'magnit' \? \{ city: 'Краснодар'/);
  assert.match(api, /'огонёк', 'огонек', 'кулинар', 'готов'/);
});
test('live price result includes its real package size for safe SKU matching', () => {
  const api = read('api/prices.js');
  const app = read('public/app.js');
  assert.match(api, /packSize: top\.u\.pack \|\| null/);
  assert.match(api, /pack_size: found\.packSize/);
  assert.match(app, /function catalogLivePackLabel/);
  assert.match(app, /Math\.abs\(actualQuantity - expected\) \/ expected > 0\.02/);
  assert.match(app, /Фактическая фасовка/);
});

test('live offers with another brand or pack size are not assigned to a different SKU image', () => {
  const app = read('public/app.js');
  assert.match(app, /genericBrands/);
  assert.match(app, /brandTokens\.some/);
  assert.match(app, /else if \(offer\) pieces\.push\(catalogLiveOfferMarkup/);
  assert.doesNotMatch(app, /if \(offer && !matchedSku\) continue/);
});
test('catalog API returns price observation expiry timestamps', () => {
  const api = read('api/catalog.js');
  assert.match(api, /'valid_until', po\.valid_until/);
  assert.match(api, /'valid_until', alt_price\.valid_until/);
  assert.equal((api.match(/SELECT price_amount, old_price_amount, price_type, availability, observed_at, valid_until, source_type/g) || []).length, 2);
});

test('manual official price snapshot is limited to the exact Magnit 1 kg chicken SKU', () => {
  const migration = read('db/migrations/0009_magnit_verified_chicken_price.sql');
  assert.match(migration, /'1000233462'/);
  assert.match(migration, /484\.99, 579\.99/);
  assert.match(migration, /'promo', 'in_stock', 'official_import'/);
  assert.match(migration, /now\(\) \+ interval '12 hours'/);
  assert.match(migration, /'0009_magnit_verified_chicken_price'/);
  assert.doesNotMatch(migration, /DELETE FROM|DROP TABLE/i);
});

test('catalog cards show the snapshot observation timestamp and stale-price warning', () => {
  const app = read('public/app.js');
  assert.match(app, /catalogPriceUpdatedLabel\(sku\.observed_at\)/);
  assert.match(app, /Цена устарела — проверь перед покупкой/);
  assert.match(app, /Другой вариант в этой сети/);
});

test('Magnit search excludes a known unavailable 1.1 kg chicken offer', () => {
  const api = read('api/prices.js');
  assert.match(api, /'фермерский продукт'/);
});
test('Magnit produce and grain catalogue migration adds official SKUs with images and short-lived prices', () => {
  const migration = read('db/migrations/0010_magnit_fresh_produce_and_grains.sql');
  for (const article of ['9072651210', '3152910002', '9072651501']) assert.ok(migration.includes("'" + article + "'"));
  assert.match(migration, /Картофель, 2 кг/);
  assert.match(migration, /Крупа гречневая первого сорта, 800 г/);
  assert.match(migration, /Бананы, 1 кг/);
  assert.match(migration, /now\(\) \+ interval '12 hours'/);
  assert.match(migration, /'0010_magnit_fresh_produce_and_grains'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations[^;]*model_base_price/is);
});
test('Magnit onion, carrot, beet, tomato and rice SKU migration includes sourced images and official prices', () => {
  const migration = read('db/migrations/0011_magnit_vegetables_and_rice.sql');
  for (const article of ['9072651204', '9072651201', '3412070011', '3412070012', '2400008529']) assert.ok(migration.includes("'" + article + "'"));
  for (const title of ['Лук репчатый, 700 г', 'Морковь, 700 г', 'Свёкла, 600 г', 'Томаты, 500 г', 'Рис Краснодарский белый круглозёрный Националь, 900 г']) assert.ok(migration.includes(title));
  assert.equal((migration.match(/images-foodtech\.magnit\.ru/g) || []).length, 5);
  assert.match(migration, /now\(\) \+ interval '12 hours'/);
  assert.match(migration, /'0011_magnit_vegetables_and_rice'/);
  assert.doesNotMatch(migration, /INSERT INTO public\.price_observations[^;]*model_base_price/is);
});
test('catalog API search also matches retailer product names and brands', () => {
  const api = read('api/catalog.js');
  assert.match(api, /FROM public\.store_products search_sku/);
  assert.match(api, /search_sku\.display_name ILIKE \$\{like\}/);
  assert.match(api, /COALESCE\(search_sku\.brand, ''\) ILIKE \$\{like\}/);
  assert.match(api, /JOIN public\.store_chains search_chain/);
});