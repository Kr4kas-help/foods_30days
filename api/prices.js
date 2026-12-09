// /api/prices — live price lookup on the official websites of Russian grocery
// chains, with an honest fallback.
//
//   GET /api/prices?store=magnit&ids=chicken,milk,eggs[&debug=1]
//
// The browser cannot call the chains' sites directly (CORS), so this function
// does it server-side. Each product is looked up on the chain's public search
// endpoint; a small, schema-agnostic extractor finds the product name and the
// current / regular price in whatever JSON the site returns. Anything that
// cannot be read live is reported with `live: false`, and the Rust engine
// falls back to its catalogue price for it.
//
// Only fixed, allow-listed hosts are ever contacted; product ids are looked up
// in a built-in dictionary, so no part of the URL is attacker-controlled.

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 2600;
const BUDGET_MS = 7000;
const CONCURRENCY = 4;
const MAX_IDS = 30;
const CACHE_TTL_MS = 15 * 60 * 1000;

/** product id (same ids as the Rust catalogue) -> search query */
const QUERIES = {
  chicken: 'Куриное филе', salmon: 'Лосось', pork: 'Свинина', beef: 'Говядина', mince: 'Фарш',
  turkey: 'Индейка', whitefish: 'Белая рыба', eggs: 'Яйца куриные', milk: 'Молоко', sourcream: 'Сметана',
  cheese: 'Сыр', butter: 'Масло сливочное', yogurt: 'Йогурт', curd: 'Творог', potato: 'Картофель',
  onion: 'Лук репчатый', carrot: 'Морковь', tomato: 'Помидоры', cucumber: 'Огурцы', cabbage: 'Капуста',
  beet: 'Свёкла', broccoli: 'Брокколи', pepper: 'Перец болгарский', garlic: 'Чеснок', greens: 'Зелень',
  mushroom: 'Шампиньоны', lemon: 'Лимон', apple: 'Яблоки', banana: 'Бананы', orange: 'Апельсины',
  squash: 'Тыква', avocado: 'Авокадо', corn: 'Кукуруза консервированная', ginger: 'Имбирь', chili: 'Перец острый',
  rice: 'Рис', pasta: 'Макароны', buckwheat: 'Гречка', oatmeal: 'Овсянка', flour: 'Мука',
  bread: 'Хлеб', sugar: 'Сахар', salt: 'Соль', oil: 'Масло растительное', tea: 'Чай',
  coffee: 'Кофе', beans: 'Фасоль', lentil: 'Чечевица', cannedtomato: 'Томаты в собственном соку',
  sausage: 'Сосиски', honey: 'Мёд', herring: 'Селёдка', mayo: 'Майонез', ketchup: 'Кетчуп',
  cocoa: 'Какао', nuts: 'Орехи', peanutbutter: 'Арахисовая паста', tuna: 'Тунец консервированный',
};

/** Official sites. `json` endpoints are tried first, then the search page. */
const STORES = {
  magnit: {
    name: 'Магнит', site: 'https://magnit.ru',
    json: [(q) => `https://magnit.ru/webgate/api/v2/goods/search?query=${q}&limit=12&offset=0`],
    page: (q) => `https://magnit.ru/search/?query=${q}`,
  },
  pyaterochka: {
    name: 'Пятёрочка', site: 'https://5ka.ru',
    json: [
      (q) => `https://5ka.ru/api/v2/products/?query=${q}&limit=12`,
      (q) => `https://5ka.ru/api/v2/special_offers/?query=${q}&limit=12`,
    ],
    page: (q) => `https://5ka.ru/search/?q=${q}`,
  },
  chizhik: {
    name: 'Чижик', site: 'https://chizhik.club',
    json: [(q) => `https://chizhik.club/api/v1/products/?search=${q}&limit=12`],
    page: (q) => `https://chizhik.club/search/?q=${q}`,
  },
  diksi: {
    name: 'Дикси', site: 'https://dixy.ru',
    json: [(q) => `https://dixy.ru/api/v2/products/search?query=${q}&limit=12`],
    page: (q) => `https://dixy.ru/search/?q=${q}`,
  },
  perekrestok: {
    name: 'Перекрёсток', site: 'https://www.perekrestok.ru',
    json: [(q) => `https://www.perekrestok.ru/api/v2/5/search?query=${q}&limit=12`],
    page: (q) => `https://www.perekrestok.ru/search/?text=${q}`,
  },
  lenta: {
    name: 'Лента', site: 'https://lenta.com',
    json: [(q) => `https://lenta.com/api/v2/search?query=${q}&limit=12`],
    page: (q) => `https://lenta.com/search/?text=${q}`,
  },
  auchan: {
    name: 'Ашан', site: 'https://www.auchan.ru',
    json: [],
    page: (q) => `https://www.auchan.ru/search/?text=${q}`,
  },
  vkusvill: {
    name: 'ВкусВилл', site: 'https://vkusvill.ru',
    json: [(q) => `https://vkusvill.ru/api/v1/search/?q=${q}&limit=12`],
    page: (q) => `https://vkusvill.ru/search/?q=${q}`,
  },
  svetofor: {
    name: 'Светофор', site: 'https://svetoforonline.ru',
    json: [],
    page: (q) => `https://svetoforonline.ru/search/?q=${q}`,
  },
  verniy: {
    name: 'Верный', site: 'https://verno-info.ru',
    json: [],
    page: (q) => `https://verno-info.ru/search/?q=${q}`,
  },
  monetka: {
    name: 'Монетка', site: 'https://www.monetka.ru',
    json: [],
    page: (q) => `https://www.monetka.ru/search/?q=${q}`,
  },
  okei: {
    name: 'Окей', site: 'https://www.okeydostavka.ru',
    json: [(q) => `https://www.okeydostavka.ru/api/v2/search?query=${q}&limit=12`],
    page: (q) => `https://www.okeydostavka.ru/search/?text=${q}`,
  },
  globus: {
    name: 'Глобус', site: 'https://online.globus.ru',
    json: [(q) => `https://online.globus.ru/api/v2/search?query=${q}&limit=12`],
    page: (q) => `https://online.globus.ru/search/?q=${q}`,
  },
};

// ----------------------------------------------------------------- helpers
const cache = new Map();

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s| |₽|руб\.?/gi, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim();
}
function stems(query) {
  return norm(query).split(' ').filter((t) => t.length >= 3).map((t) => (t.length > 5 ? t.slice(0, 5) : t));
}

const NAME_KEYS = ['name', 'title', 'productname', 'product_name', 'goodsname', 'goods_name', 'itemname', 'nm', 'text'];
const OLD_RE = /(old|regular|base|list|normal|before|withoutdiscount|priceold|ценадо)/i;
const PRICE_RE = /(price|cost|цена|sum)/i;
const VALUE_RE = /^(value|amount|price|cost|sum)$/i;

function readPrices(o) {
  let cur = null;
  let old = null;
  const put = (bucket, n) => {
    if (n === null || n <= 0 || n > 100000) return;
    if (bucket === 'old') old = old === null ? n : Math.max(old, n);
    else cur = cur === null ? n : Math.min(cur, n);
  };
  for (const [k, v] of Object.entries(o)) {
    if (v === null || typeof v === 'number' || typeof v === 'string') {
      if (!PRICE_RE.test(k)) continue;
      put(OLD_RE.test(k) ? 'old' : 'cur', num(v));
      continue;
    }
    if (typeof v !== 'object') continue;
    const parentOld = OLD_RE.test(k);
    const parentCur = /discount|sale|promo|current|new|special/i.test(k);
    for (const [k2, v2] of Object.entries(v)) {
      if (v2 === null || typeof v2 === 'number' || typeof v2 === 'string') {
        if (VALUE_RE.test(k2) || PRICE_RE.test(k2)) put(parentOld || OLD_RE.test(k2) ? 'old' : 'cur', num(v2));
        else if (parentCur && /^(value|amount)$/i.test(k2)) put('cur', num(v2));
        continue;
      }
      if (typeof v2 !== 'object') continue;
      const bucket = parentOld || OLD_RE.test(k2) ? 'old' : parentCur || /discount|sale|promo|current|new|special/i.test(k2) ? 'cur' : null;
      for (const [k3, v3] of Object.entries(v2)) {
        if (v3 === null || typeof v3 === 'number' || typeof v3 === 'string') {
          if (VALUE_RE.test(k3) || PRICE_RE.test(k3)) put(bucket || (OLD_RE.test(k3) ? 'old' : 'cur'), num(v3));
        }
      }
    }
  }
  if (cur === null && old === null) return null;
  const price = cur === null ? old : cur;
  const was = cur !== null && old !== null && old > cur ? old : 0;
  return { price, old: was };
}

function nameOf(o) {
  for (const k of Object.keys(o)) {
    if (NAME_KEYS.includes(k.toLowerCase()) && typeof o[k] === 'string' && o[k].length > 2) return o[k];
  }
  return null;
}

/** Walk any JSON shape and collect {name, price, old} candidates. */
function collect(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return;
  if (Array.isArray(node)) {
    for (const x of node) collect(x, out, depth + 1);
    return;
  }
  const name = nameOf(node);
  if (name) {
    const pr = readPrices(node);
    if (pr) out.push({ name, ...pr });
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') collect(v, out, depth + 1);
  }
}

function bestMatch(cands, query) {
  const st = stems(query);
  if (!st.length) return null;
  let best = null;
  for (const c of cands) {
    const n = norm(c.name);
    let score = 0;
    for (const s of st) if (n.includes(s)) score++;
    if (score < st.length) continue; // every meaningful word of the query must be there
    const exact = n === norm(query) ? 1 : 0;
    const rank = score * 10 + exact * 5 - Math.min(40, n.length) / 100;
    if (!best || rank > best.rank) best = { ...c, rank };
  }
  return best;
}

async function get(url, accept) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'ru-RU,ru;q=0.9' },
    });
    const text = await res.text();
    return { status: res.status, type: res.headers.get('content-type') || '', text };
  } catch (e) {
    return { status: 0, type: '', text: '', error: String(e && e.name === 'AbortError' ? 'timeout' : e) };
  } finally {
    clearTimeout(timer);
  }
}

function jsonCandidates(text) {
  const out = [];
  try {
    collect(JSON.parse(text), out);
    return out;
  } catch { /* not JSON */ }
  return null;
}

/** JSON-LD and embedded JSON blobs from an HTML page. */
function htmlCandidates(html) {
  const out = [];
  const blocks = [];
  const reLd = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = reLd.exec(html))) blocks.push(m[1]);
  const reNext = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = reNext.exec(html))) blocks.push(m[1]);
  for (const b of blocks) {
    try { collect(JSON.parse(b), out); } catch { /* skip */ }
  }
  return out;
}

async function lookup(storeId, id, diag) {
  const store = STORES[storeId];
  const query = QUERIES[id];
  const key = `${storeId}:${id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) return hit.v;

  const attempts = [];
  let found = null;
  const urls = [...store.json.map((f) => [f(encodeURIComponent(query)), 'json']), [store.page(encodeURIComponent(query)), 'html']];
  for (const [url, kind] of urls) {
    const r = await get(url, kind === 'json' ? 'application/json, text/plain;q=0.8' : 'text/html,application/xhtml+xml');
    let cands = null;
    if (r.status === 200 && r.text) {
      cands = kind === 'json' ? jsonCandidates(r.text) : htmlCandidates(r.text);
      if (cands === null) cands = htmlCandidates(r.text);
      if (cands && cands.length) {
        const b = bestMatch(cands, query);
        if (b) { found = { ...b, url }; break; }
      }
    }
    attempts.push({ url, kind, status: r.status, type: r.type, bytes: r.text ? r.text.length : 0, candidates: cands ? cands.length : -1, error: r.error });
  }
  if (diag) diag.push({ id, query, attempts, found: found ? { name: found.name, price: found.price, old: found.old } : null });

  const value = found
    ? { id, query, name: found.name, price: found.price, old: found.old, live: true, source: found.url }
    : { id, query, price: 0, old: 0, live: false, source: '' };
  cache.set(key, { t: Date.now(), v: value });
  return value;
}

async function pool(ids, worker, deadline) {
  const out = new Array(ids.length);
  let i = 0;
  const run = async () => {
    while (i < ids.length) {
      const idx = i++;
      if (Date.now() > deadline) { out[idx] = { id: ids[idx], query: QUERIES[ids[idx]], price: 0, old: 0, live: false, source: '' }; continue; }
      out[idx] = await worker(ids[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, run));
  return out;
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const storeId = url.searchParams.get('store') || 'magnit';
  const debug = url.searchParams.get('debug') === '1';
  const store = STORES[storeId];
  if (!store) {
    res.status(400).json({ error: 'unknown_store', stores: Object.keys(STORES) });
    return;
  }
  const raw = (url.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean);
  let ids = raw.filter((id) => Object.prototype.hasOwnProperty.call(QUERIES, id));
  if (!ids.length) ids = Object.keys(QUERIES);
  ids = [...new Set(ids)].slice(0, MAX_IDS);

  const diag = debug ? [] : null;
  const deadline = Date.now() + BUDGET_MS;
  const items = await pool(ids, (id) => lookup(storeId, id, diag), deadline);
  const live = items.filter((x) => x.live).length;

  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
  res.status(200).json({
    store: storeId,
    storeName: store.name,
    site: store.site,
    updated: new Date().toISOString(),
    source: live === 0 ? 'model' : live === items.length ? 'live' : 'mixed',
    live,
    total: items.length,
    items,
    ...(debug ? { diagnostics: diag } : {}),
  });
}
