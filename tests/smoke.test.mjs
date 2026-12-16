import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('core application files are present', () => {
  for (const file of [
    'public/index.html',
    'public/app.js',
    'public/styles.css',
    'public/engine/legkost_engine.js',
    'public/engine/legkost_engine_bg.wasm',
    'api/prices.js',
    'src/lib.rs',
    'src/engine.rs',
    'src/data.rs',
    'src/model.rs',
    'vercel.json',
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), `Missing required file: ${file}`);
  }
});

test('static app shell references its frontend assets', () => {
  const html = read('public/index.html');
  assert.match(html, /<html lang="ru">/);
  assert.match(html, /href="\/styles\.css"/);
  assert.match(html, /src="\/app\.js"/);
});

test('Vercel build output matches the static frontend directory', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.equal(config.outputDirectory, 'public');
  assert.equal(config.buildCommand, 'node scripts/build.mjs');
});

test('build script checks the expected committed WASM artifacts', () => {
  const build = read('scripts/build.mjs');
  assert.match(build, /legkost_engine\.js/);
  assert.match(build, /legkost_engine_bg\.wasm/);
  assert.match(build, /LEGKOST_PREBUILT/);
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
    assert.ok(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Missing ${table}`);
  }
  assert.match(migration, /REFERENCES neon_auth\."user"\(id\) ON DELETE CASCADE/);
  assert.match(migration, /'plus_monthly'.*29900/s);
  assert.match(migration, /'plus_monthly'.*7/s);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|SCHEMA)\b/i);
  assert.match(migration, /ON CONFLICT \(id\) DO NOTHING/);
});


test('account API stores normalized pantry, weekly plan, meals and shopping list rows', () => {
  const api = read('api/account.js');
  for (const table of [
    'public.pantry_items',
    'public.weekly_plans',
    'public.planned_meals',
    'public.shopping_lists',
    'public.shopping_list_items',
  ]) {
    assert.ok(api.includes(table), `Account API is missing normalized storage for ${table}`);
  }
  assert.match(api, /jsonb_to_recordset/);
  assert.match(api, /status = 'archived'/);
  assert.match(api, /app_state_updated_at/);
});

test('frontend sync sends pantry selections, planned meals and checked shopping items', () => {
  const app = read('public/app.js');
  assert.match(app, /pantry_items:/);
  assert.match(app, /weekly_plan:/);
  assert.match(app, /day_number: Number\(item\.day\) \+ 1/);
  assert.match(app, /is_checked: !!CHECKED\[item\.product\]/);
});
