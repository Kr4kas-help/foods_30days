#!/usr/bin/env node
// Builds the Rust engine (crate `legkost-engine`) to WebAssembly and puts the
// wasm-bindgen output into public/engine/, where the front-end imports it.
//
//   npm run build            # compile from source (installs Rust if missing)
//   LEGKOST_PREBUILT=1 ...   # trust the committed public/engine/ artifact
//
// If the toolchain cannot be installed (offline machine, missing curl/xz …)
// the script falls back to the prebuilt artifact in public/engine/ so the
// site still deploys; set LEGKOST_STRICT=1 to make any failure fatal.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'engine');
const WASM = path.join(ROOT, 'target', 'wasm32-unknown-unknown', 'release', 'legkost_engine.wasm');
const WB_VERSION = '0.2.130'; // must equal wasm-bindgen in Cargo.toml
const STRICT = process.env.LEGKOST_STRICT === '1';

const sh = (cmd, opts = {}) => execSync(cmd, { stdio: 'inherit', cwd: ROOT, ...opts });
const have = (bin) => {
  try { execSync(`command -v ${bin}`, { stdio: 'ignore' }); return true; } catch { return false; }
};
const log = (msg) => console.log(`[build] ${msg}`);

function prebuiltReady() {
  return fs.existsSync(path.join(OUT, 'legkost_engine.js')) && fs.existsSync(path.join(OUT, 'legkost_engine_bg.wasm'));
}

function ensureRust() {
  if (have('cargo')) return;
  log('Rust toolchain not found — installing via rustup (minimal profile + wasm32 target)…');
  sh("curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable -t wasm32-unknown-unknown");
  process.env.PATH = `${path.join(os.homedir(), '.cargo', 'bin')}:${process.env.PATH}`;
  if (!have('cargo')) throw new Error('cargo is still unavailable after rustup install');
}

function targetTriple() {
  const arch = os.arch() === 'arm64' ? 'aarch64' : 'x86_64';
  if (os.platform() === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-musl`;
}

function ensureWasmBindgen() {
  try {
    const v = execSync('wasm-bindgen --version', { encoding: 'utf8' }).trim();
    if (v.includes(WB_VERSION)) { log(`using ${v}`); return 'wasm-bindgen'; }
    log(`found ${v}, need ${WB_VERSION} — downloading the matching CLI`);
  } catch { /* not installed */ }
  const triple = targetTriple();
  const name = `wasm-bindgen-${WB_VERSION}-${triple}`;
  const url = `https://github.com/rustwasm/wasm-bindgen/releases/download/${WB_VERSION}/${name}.tar.gz`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
  log(`downloading ${url}`);
  sh(`curl -fsSL "${url}" | tar -xz -C "${dir}"`);
  const bin = path.join(dir, name, 'wasm-bindgen');
  if (!fs.existsSync(bin)) throw new Error('wasm-bindgen binary missing in the archive');
  return bin;
}

function buildBrowserAuth() {
  const authBaseUrl = process.env.NEON_AUTH_BASE_URL || process.env.VITE_NEON_AUTH_URL || '';
  const config = `globalThis.LEGKOST_CONFIG = Object.freeze({ authBaseUrl: ${JSON.stringify(authBaseUrl)} });\n`;
  fs.writeFileSync(path.join(ROOT, 'public', 'runtime-config.js'), config);
  sh('npx esbuild src/auth-client.js --bundle --minify --target=es2020 --format=esm --outfile=public/auth-client.js');
  log('browser auth client ready');
}

function main() {
  buildBrowserAuth();
  sh('node --check public/app.js && node --check api/account.js');
  log('JavaScript syntax checks passed');
  if (process.env.LEGKOST_PREBUILT === '1') {
    if (!prebuiltReady()) throw new Error('LEGKOST_PREBUILT=1 but public/engine/ has no artifact');
    log('using prebuilt engine');
    return;
  }
  try {
    ensureRust();
    log('cargo build --release --target wasm32-unknown-unknown');
    sh('cargo build --release --target wasm32-unknown-unknown');
    if (!fs.existsSync(WASM)) throw new Error(`missing ${WASM}`);
    const bin = ensureWasmBindgen();
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    sh(`"${bin}" --target web --no-typescript --out-dir "${OUT}" --out-name legkost_engine "${WASM}"`);
    if (!prebuiltReady()) throw new Error('wasm-bindgen did not produce the expected files');
    const kb = Math.round(fs.statSync(path.join(OUT, 'legkost_engine_bg.wasm')).size / 1024);
    log(`engine ready: public/engine/legkost_engine_bg.wasm (${kb} KB)`);
  } catch (e) {
    if (STRICT) throw e;
    console.warn(`[build] WASM build failed: ${e.message}`);
    if (prebuiltReady()) {
      console.warn('[build] falling back to the prebuilt engine in public/engine/');
      return;
    }
    throw e;
  }
}

main();
