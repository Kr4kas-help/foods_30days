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
