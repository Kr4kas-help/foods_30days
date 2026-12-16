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
