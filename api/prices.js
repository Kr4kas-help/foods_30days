// /api/prices — live prices from the official websites of Russian grocery chains.
//
//   GET /api/prices?store=magnit&ids=chicken,milk,eggs[&debug=1][&fresh=1]
//
// The browser cannot call the chains' sites directly (CORS), so this function
// does it server-side. Every chain has an adapter that reads the same public
// catalog the official site uses (Magnit webgate, Auchan /v1/search, Globus
// Next.js state, VkusVill MCP, plus a schema-agnostic fallback for the rest).
//
// A store sells packs ("Молоко 3,2% 900 мл — 79,99 ₽") while the Rust engine
// prices products per catalogue unit (₽/кг, ₽/л, ₽/уп, ₽/шт). Each live pack
// price is therefore converted to the catalogue unit, sanity-checked against
// the catalogue, and returned as a ready-to-use price override. Anything that
// cannot be read live comes back with `live: false` and the engine falls back
// to its model price for that product.
//
// Only fixed, allow-listed hosts are ever contacted and product ids are looked
// up in a built-in table, so no part of the request is attacker-controlled.

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 4500;
const BUDGET_MS = 13000;
const CONCURRENCY = 6;
const MAX_IDS = 40;
const CACHE_TTL_MS = 20 * 60 * 1000;
const MAGNIT_STORE = '992301'; // magnit.ru's default anonymous catalog store
const AUCHAN_MERCHANT = 3; // Moscow, Marfino

// ---------------------------------------------------------------- catalogue
const MEAT_NEG = ['обжарен', 'тушен', 'отвар', 'варен']; // cooked meat is not the raw product
// q: search queries (tried in order), unit: catalogue unit, base: catalogue
// price used only as a sanity range, pack: expected pack for "уп",
// piece: grams in one piece/bunch, can: sold per can/loaf/pack.
const SPEC = {
  chicken: { q: ['Филе куриное', 'Филе цыпленка', 'Грудка цыпленка'], unit: 'кг', base: 350, neg: ['полуфабрикат', 'запечен', 'гриль', 'буженин', 'карпаччо', 'тартар', 'сашими', 'суши', 'ролл', 'деликатес', ...MEAT_NEG] },
  salmon: { q: ['Лосось'], unit: 'г', base: 2.2, neg: ['икра', 'молок', 'стейк', 'лососев'] },
  pork: { q: ['Свинина'], unit: 'кг', base: 320, neg: ['полуфабрикат', 'запечен', 'гриль', 'буженин', 'карпаччо', 'тартар', 'сашими', 'суши', 'ролл', 'деликатес', ...MEAT_NEG] },
  beef: { q: ['Говядина'], unit: 'кг', base: 700, neg: ['полуфабрикат', 'запечен', 'гриль', 'буженин', 'карпаччо', 'тартар', 'сашими', 'суши', 'ролл', 'деликатес', 'ростбиф', 'язык', 'печень', 'сердц', 'легкое', 'рубец', 'хвост', 'кость', ...MEAT_NEG] },
  mince: { q: ['Фарш'], unit: 'кг', base: 400, neg: ['полуфабрикат', 'запечен', 'гриль', 'деликатес'] },
  turkey: { q: ['Филе индейки', 'Индейка'], unit: 'кг', base: 450, neg: ['полуфабрикат', 'запечен', 'гриль', 'деликатес', 'бедро', 'голень', 'крыл', 'печень', 'сердц', 'желуд', ...MEAT_NEG] },
  whitefish: { q: ['Треска'], unit: 'кг', base: 450, neg: ['икра', 'молок', 'стейк', 'котлет', 'наггетс', 'полуфабрикат', 'тресков'] },
  eggs: { q: ['Яйца куриные'], unit: 'уп', base: 90, pack: [10, 'шт'], neg: ['перепелин', 'утин', 'гусин', 'индюш', 'страус', 'крашен', 'пасхальн', 'яичн', 'омлет', 'меланж', 'белок', 'желток'] },
  milk: { q: ['Молоко'], unit: 'л', base: 80 },
  sourcream: { q: ['Сметана'], unit: 'уп', base: 90, pack: [300, 'г'] },
  cheese: { q: ['Сыр Российский', 'Сыр полутвердый'], unit: 'кг', base: 700, neg: ['сырник', 'плавлен', 'брынз', 'фета', 'моцарелл', 'пармезан', 'дорблю', 'камамбер', 'бри=', 'рокфор', 'чеддер', 'гауда', 'эдам', 'маасдам', 'сулугуни', 'адыгейск', 'закусочн', 'шарики', 'косичк', 'чечил', 'рассольн', 'легкий', 'лёгкий', 'диетическ', 'белорусск', 'ломтик'] },
  butter: { q: ['Масло сливочное'], unit: 'уп', base: 180, pack: [180, 'г'], neg: ['спред', 'маргарин', 'растительн', 'топлен', 'гхи', 'какао', 'шоколад', 'печенье', 'вафел', 'конфет', 'морожен', 'крем', 'соус', 'паста', 'чипсы', 'попкорн', 'суфле', 'заварн', 'слоен', 'тесто', 'круассан', 'булочк', 'пирож', 'торт', 'десерт', 'напиток', 'жир='] },
  yogurt: { q: ['Йогурт'], unit: 'уп', base: 60, pack: [350, 'г'] },
  curd: { q: ['Творог'], unit: 'уп', base: 90, pack: [200, 'г'] },
  potato: { q: ['Картофель'], unit: 'кг', base: 40, neg: ['пюре', 'фри', 'драник', 'крокет', 'крахмал', 'мука'] },
  onion: { q: ['Лук репчатый'], unit: 'кг', base: 50, neg: ['зелен', 'порей', 'лукович', 'севок', 'кольца'] },
  carrot: { q: ['Морковь'], unit: 'кг', base: 50, neg: ['корейск'] },
  tomato: { q: ['Томаты', 'Помидоры'], unit: 'кг', base: 120, neg: ['томатн'] },
  cucumber: { q: ['Огурцы'], unit: 'кг', base: 120, neg: ['корнишон'] },
  cabbage: { q: ['Капуста'], unit: 'кг', base: 50, neg: ['брокколи', 'цветная', 'брюссельск', 'пекинск', 'савойск', 'краснокочан'] },
  beet: { q: ['Свёкла'], unit: 'кг', base: 60 },
  broccoli: { q: ['Брокколи'], unit: 'г', base: 0.8, keep: ['заморож'] },
  pepper: { q: ['Перец болгарский', 'Перец сладкий'], unit: 'шт', base: 70, piece: 150, neg: ['лечо', 'острый', 'чили', 'халапеньо', 'черный', 'чёрный', 'молотый', 'паприка'] },
  garlic: { q: ['Чеснок'], unit: 'шт', base: 25, piece: 50, neg: ['молотый', 'хлеб', 'тост'] },
  greens: { q: ['Укроп', 'Петрушка'], unit: 'пуч', base: 40, piece: 50 },
  mushroom: { q: ['Шампиньоны'], unit: 'г', base: 0.4, neg: ['фарш'] },
  lemon: { q: ['Лимон'], unit: 'шт', base: 60, piece: 120 },
  apple: { q: ['Яблоки'], unit: 'кг', base: 90 },
  banana: { q: ['Бананы'], unit: 'кг', base: 80 },
  orange: { q: ['Апельсины'], unit: 'кг', base: 90 },
  squash: { q: ['Тыква'], unit: 'кг', base: 60 },
  avocado: { q: ['Авокадо'], unit: 'шт', base: 120, piece: 200 },
  corn: { q: ['Кукуруза консервированная', 'Кукуруза'], unit: 'шт', base: 70, can: true, neg: ['хлоп', 'попкорн', 'мука', 'крупа', 'початк', 'кочан', 'вареная', 'вареный', 'отвар', 'зам', 'нут'] },
  ginger: { q: ['Имбирь'], unit: 'шт', base: 40, piece: 80, neg: ['молотый', 'леденц', 'пастилки'] },
  chili: { q: ['Перец острый', 'Перец чили'], unit: 'шт', base: 30, piece: 40, neg: ['молотый', 'халапеньо', 'черный', 'чёрный', 'паприка', 'болгарск', 'сладк'] },
  rice: { q: ['Рис'], unit: 'кг', base: 90, neg: ['ризотто', 'паэлья', 'суши', 'ролл'] },
  pasta: { q: ['Макароны'], unit: 'кг', base: 90, neg: ['лазанья'] },
  buckwheat: { q: ['Гречка'], unit: 'кг', keep: ['гречнев'], base: 90 },
  oatmeal: { q: ['Овсяные хлопья', 'Геркулес'], unit: 'кг', base: 100, neg: ['отруб'] },
  flour: { q: ['Мука'], unit: 'кг', base: 70, neg: ['спагетти', 'макарон', 'панировк'] },
  bread: { q: ['Хлеб'], unit: 'шт', base: 50, can: true, keep: ['нарезк'], neg: ['булочк', 'булка', 'багет', 'лаваш', 'лепешк', 'пит', 'тортилья', 'крендел', 'сушки', 'баранки', 'бублик'] },
  sugar: { q: ['Сахар'], unit: 'кг', base: 80, neg: ['подсласт', 'сахарозам', 'тростников', 'коричнев', 'бурый', 'пудра', 'рафинад', 'палочк', 'тростник'] },
  salt: { q: ['Соль'], unit: 'шт', base: 30, can: true, neg: ['морская', 'крупн', 'мелк', 'помол', 'чеснок', 'перец', 'травы', 'лавров'] },
  oil: { q: ['Масло растительное', 'Масло подсолнечное'], unit: 'л', base: 120, neg: ['сливочн', 'гхи', 'кунжут', 'льнян', 'коноплян', 'тыквен', 'арахисов', 'грецк', 'авокадо', 'жожоба', 'касторов', 'вазелин', 'машин', 'моторн', 'смазк', 'оливков', 'жир='] },
  tea: { q: ['Чай'], unit: 'уп', base: 90, pack: [100, 'г'], neg: ['чайник', 'чайниц', 'посуд', 'кружк', 'чашк', 'самовар', 'подарочн'] },
  coffee: { q: ['Кофе'], unit: 'уп', base: 250, pack: [250, 'г'], neg: ['кофемашин', 'кофемолк', 'турк', 'джезв', 'гейзер', 'капучинатор', 'чашк', 'кружк', 'посуд', 'подарочн'] },
  beans: { q: ['Фасоль'], unit: 'г', base: 0.3, neg: ['стручков', 'зелен', 'пятнист'] },
  lentil: { q: ['Чечевица'], unit: 'г', base: 0.25 },
  cannedtomato: { q: ['Томаты в собственном соку', 'Томаты в томатном соке', 'Томаты консервированные'], unit: 'шт', base: 80, can: true, neg: ['резан', 'измельч'] },
  sausage: { q: ['Сосиски'], unit: 'уп', base: 180, pack: [400, 'г'], neg: ['гриль', 'запечен'] },
  honey: { q: ['Мёд'], unit: 'уп', base: 200, pack: [200, 'г'], neg: ['сотов', 'подарочн'] },
  herring: { q: ['Сельдь', 'Селёдка'], unit: 'шт', base: 150, piece: 300, keep: ['солен', 'малосол', 'слабосол', 'нарезк'], neg: ['икра', 'молок', 'шпрот', 'кильк', 'сардин', 'скумбр', 'лосос', 'семга', 'форел', 'тунец', 'треск', 'минтай', 'хек', 'пресерв'] },
  mayo: { q: ['Майонез'], unit: 'уп', base: 90, pack: [400, 'г'] },
  ketchup: { q: ['Кетчуп'], unit: 'уп', base: 90, pack: [400, 'г'] },
  cocoa: { q: ['Какао'], unit: 'уп', base: 150, pack: [100, 'г'] },
  nuts: { q: ['Орехи'], unit: 'уп', base: 250, pack: [200, 'г'], neg: ['арахис', 'глазур', 'смесь', 'подарочн'] },
  peanutbutter: { q: ['Арахисовая паста'], unit: 'уп', base: 200, pack: [250, 'г'] },
  tuna: { q: ['Тунец консервированный', 'Тунец в собственном соку'], unit: 'шт', base: 120, can: true, neg: ['икра', 'молок', 'шпрот', 'кильк', 'сардин', 'скумбр', 'лосос', 'семга', 'форел', 'сельд', 'треск', 'минтай', 'хек', 'пресерв'] },
};

// Words that mean "this is not the raw product we are looking for": dishes,
// sweets, drinks, processed foods, household goods, cosmetics, pet food, garden.
const GLOBAL_NEG = [
  'соус', 'кетчуп', 'майонез', 'горчиц', 'хрен', 'аджик', 'уксус', 'маринад', 'приправ', 'специ', 'порошок', 'кубик', 'бульон',
  'суп', 'борщ', 'салат', 'готово', 'блюдо', 'набор', 'закуск', 'снек', 'чипсы', 'сухарик', 'гренк', 'хлебц', 'батончик', 'мюсли', 'гранол', 'каша',
  'десерт', 'крем', 'торт', 'пирог', 'печенье', 'вафел', 'конфет', 'шоколад', 'карамел', 'мармелад', 'зефир', 'халва', 'пастил', 'суфле', 'пудинг', 'мусс', 'желе', 'морожен',
  'напиток', 'коктейл', 'смузи', 'сироп', 'сок', 'компот', 'варень', 'джем', 'повидл', 'чай', 'кофе', 'какао', 'цикорий',
  'тесто', 'блинчик', 'оладь', 'вареник', 'пельмен', 'манты', 'хинкали', 'чебурек', 'пицц', 'лапша', 'панировк', 'кляр', 'сэндвич', 'бургер', 'хот-дог', 'шаурма', 'пирож', 'кекс', 'рулет', 'круассан', 'слойк', 'пончик', 'бейгл', 'маффин', 'корж', 'бисквит', 'запеканк', 'сырник',
  'колбас', 'сосиск', 'ветчин', 'паштет', 'риет', 'наггетс', 'котлет', 'тефтел', 'фрикадел', 'голубц', 'шашлык', 'холодец', 'студень',
  'консерв', 'заморож', 'сушен', 'жарен', 'копчен', 'солен', 'малосол', 'слабосол', 'вялен', 'нарезк', 'маринов', 'квашен', 'корейск',
  'заменител', 'растительн', 'соев', 'кокос', 'овсян', 'миндальн', 'рисов', 'гречнев', 'безлактоз', 'топлен', 'сгущен', 'сухое', 'сухой',
  'пюре', 'паста', 'намазк',
  'космет', 'шампун', 'мыло', 'лосьон', 'маск', 'скраб', 'гель', 'пена', 'средств', 'моющ', 'чист', 'освеж', 'аромат', 'свеча', 'бумага', 'салфетк', 'подушк', 'матрас', 'наволочк', 'игрушк', 'корм', 'семена', 'рассада', 'саженц', 'грунт', 'удобрен', 'горшок', 'кашпо',
  'спрей', 'фритюр', 'кулинар', 'маргарин', 'спред', 'сало', 'бекон', 'смалец', 'шпик',
  'фарш', 'стрипс', 'стейк', 'медальон', 'шницел', 'отбивн', 'эскалоп', 'гуляш', 'бефстроганов', 'жюльен', 'поджарк',
  // ready-to-eat wording: phrases, matched as a whole
  'су вид', 'в соусе', 'с соусом', 'в маринаде', 'с травами', 'с пряностями', 'с чесноком', 'с перцем',
  'нектар', 'приготовл',
];


/** Official sites. `search` is the chain adapter; `page`/`json` feed the generic fallback. */
// live: false — the chain's public catalog cannot be read from the serverless
// runtime (checked 2026-12-09 from the deployment, region iad1): 403/401 from a
// WAF or no answer at all. The adapter is kept so it can be switched on again
// where the site is reachable; until then the plan uses catalogue prices.
const STORES = {
  magnit: {
    name: 'Магнит', site: 'https://magnit.ru', search: magnitSearch, parallel: 4,
    json: [], page: (q) => `https://magnit.ru/search/?query=${q}`,
  },
  pyaterochka: {
    name: 'Пятёрочка', site: 'https://5ka.ru', live: false,
    json: [
      (q) => `https://5ka.ru/api/v2/products/?query=${q}&limit=12`,
      (q) => `https://5ka.ru/api/v2/special_offers/?query=${q}&limit=12`,
    ],
    page: (q) => `https://5ka.ru/search/?q=${q}`,
  },
  chizhik: {
    name: 'Чижик', site: 'https://chizhik.club', live: false,
    json: [], page: (q) => `https://chizhik.club/search/?q=${q}`,
  },
  diksi: {
    name: 'Дикси', site: 'https://dixy.ru', live: false,
    json: [(q) => `https://dixy.ru/ajax/listing-json.php?search=${q}&limit=12`],
    page: (q) => `https://dixy.ru/search/?q=${q}`,
  },
  perekrestok: {
    name: 'Перекрёсток', site: 'https://www.perekrestok.ru', live: false,
    json: [], page: (q) => `https://www.perekrestok.ru/search/?text=${q}`,
  },
  lenta: {
    name: 'Лента', site: 'https://lenta.com', live: false,
    json: [], page: (q) => `https://lenta.com/search/?text=${q}`,
  },
  auchan: {
    name: 'Ашан', site: 'https://www.auchan.ru', search: auchanSearch, live: false,
    json: [], page: (q) => `https://www.auchan.ru/search/?text=${q}`,
  },
  vkusvill: {
    name: 'ВкусВилл', site: 'https://vkusvill.ru', search: vkusvillSearch, parallel: 6,
    json: [], page: (q) => `https://vkusvill.ru/search/?q=${q}`,
  },
  svetofor: {
    name: 'Светофор', site: 'https://svetoforonline.ru', live: false,
    json: [], page: (q) => `https://svetoforonline.ru/search/?q=${q}`,
  },
  verniy: {
    name: 'Верный', site: 'https://verno-info.ru', live: false,
    json: [], page: (q) => `https://verno-info.ru/search/?q=${q}`,
  },
  monetka: {
    name: 'Монетка', site: 'https://www.monetka.ru', live: false,
    json: [], page: (q) => `https://www.monetka.ru/search/?q=${q}`,
  },
  okei: {
    name: 'Окей', site: 'https://www.okeydostavka.ru', live: false,
    json: [], page: (q) => `https://www.okeydostavka.ru/search/?text=${q}`,
  },
  globus: {
    name: 'Глобус', site: 'https://www.globus.ru', search: globusSearch, live: false,
    json: [], page: (q) => `https://www.globus.ru/search?q=${q}`,
  },
};

const PROBE_HOSTS = new Set([
  'magnit.ru', '5ka.ru', 'chizhik.club', 'app.chizhik.club', 'dixy.ru', 'www.perekrestok.ru', 'lenta.com',
  'www.auchan.ru', 'vkusvill.ru', 'mcp.vkusvill.ru', 'svetoforonline.ru', 'verno-info.ru', 'verno-dostavka.ru',
  'www.monetka.ru', 'www.okeydostavka.ru', 'www.globus.ru', 'online.globus.ru',
]);

// ----------------------------------------------------------------- helpers
const cache = new Map();
const health = new Map(); // store -> { fail, until }

// Politeness: no more than `parallel` requests to one chain at a time, however
// many products and wordings are being looked up.
const gates = new Map(); // store -> { limit, active, queue }
function acquire(storeId) {
  const limit = (STORES[storeId] && STORES[storeId].parallel) || 4;
  let g = gates.get(storeId);
  if (!g) { g = { limit, active: 0, queue: [] }; gates.set(storeId, g); }
  return new Promise((resolve) => {
    const start = () => {
      g.active++;
      resolve(() => {
        g.active--;
        const next = g.queue.shift();
        if (next) next();
      });
    };
    if (g.active < g.limit) start();
    else g.queue.push(start);
  });
}

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s| |₽|руб\.?/gi, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const kop = (v) => { const n = num(v); return n === null || n <= 0 ? null : Math.round(n) / 100; };
const round2 = (v) => Math.round((v + 1e-9) * 100) / 100; // +epsilon: 19.99 × 1000 / 400 must round to 49.98, not 49.97

function norm(s) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim();
}
// a few words change their stem in the shop's wording: "гречка" -> "гречневая"
const STEM_FIX = { яйца: 'яйц', яйцо: 'яйц', гречка: 'греч', гречневая: 'греч' };
function stems(query) {
  // the soft sign is dropped so that "хлопья" and "хлопьев" share the stem "хлоп"
  return norm(query).replace(/ь/g, '').split(' ').filter((t) => t.length >= 3).map((t) => STEM_FIX[t] || (t.length > 4 ? t.slice(0, 4) : t));
}
/** Words that mean the shop sells something else: ready food, sweets, household goods. */
function negatives(spec, query) {
  const q = norm(query);
  const keep = (spec.keep || []).map(norm);
  // a word the product itself is called by ("консервированная" tuna) is not a reason to reject it
  const base = GLOBAL_NEG.filter((w) => !q.includes(norm(w)) && !keep.includes(norm(w)));
  // "=" at the end asks for the whole word: "жир=" does not reject "жирность"
  return base.concat(spec.neg || []).map((w) => (w.endsWith('=') ? `${norm(w.slice(0, -1))}=` : norm(w)));
}

/** Pack size in a product title: "Молоко 3,2% 900 мл" -> { ml: 900 }. */
const PACK_RE = /(\d+(?:[.,]\d+)?)\s*(килограмм|грамм|миллилитр|литр|кг|гр|мл|шт|штук|уп|пач|бут|бан|г|л)\.?(?![a-zа-я])/gi;
function parsePack(text) {
  if (!text) return null;
  const t = String(text).toLowerCase().replace(/ё/g, 'е');
  const out = { g: 0, ml: 0, pcs: 0 };
  let found = false;
  let m;
  PACK_RE.lastIndex = 0;
  while ((m = PACK_RE.exec(t))) {
    const v = Number(m[1].replace(',', '.'));
    if (!(v > 0)) continue;
    const u = m[2];
    if (u === 'кг' || u === 'килограмм') out.g = v * 1000;
    else if (u === 'г' || u === 'гр' || u === 'грамм') out.g = v;
    else if (u === 'л' || u === 'литр') out.ml = v * 1000;
    else if (u === 'мл' || u === 'миллилитр') out.ml = v;
    else out.pcs = v;
    found = true;
  }
  const mm = /(\d+)\s*[xх×*]\s*(\d+(?:[.,]\d+)?)\s*(кг|гр|г|мл|л|шт)\.?(?![a-zа-я])/i.exec(t);
  if (mm) {
    const n = Number(mm[1]);
    const v = Number(mm[2].replace(',', '.'));
    const u = mm[3];
    if (u === 'кг') out.g = n * v * 1000;
    else if (u === 'г' || u === 'гр') out.g = n * v;
    else if (u === 'л') out.ml = n * v * 1000;
    else if (u === 'мл') out.ml = n * v;
    else out.pcs = n * v;
    found = true;
  }
  return found ? out : null;
}

/** Pack price -> price per catalogue unit. */
function toUnit(c0, spec) {
  const pack = c0.pack || parsePack(`${c0.name} ${c0.size || ''}`);
  const conv = (c, p) => {
    if (!(p > 0)) return 0;
    const perKg = c.perKg > 0 ? c.perKg : pack && pack.g ? p / (pack.g / 1000) : null;
    const perL = c.perL > 0 ? c.perL : pack && (pack.ml || pack.g) ? p / ((pack.ml || pack.g) / 1000) : null;
    switch (spec.unit) {
      case 'кг': return perKg || p;
      case 'г': return (perKg || p) / 1000;
      case 'л': return perL || p;
      case 'уп': {
        // the catalogue pack ("уп") has a fixed size, a shop may sell another one
        if (!spec.pack) return p;
        const u = spec.pack[1];
        const want = spec.pack[0] * (u === 'кг' || u === 'л' ? 1000 : 1);
        if (c.perKg > 0 && (u === 'г' || u === 'кг')) return (c.perKg * want) / 1000;
        if (c.perL > 0 && (u === 'мл' || u === 'л')) return (c.perL * want) / 1000;
        const have = u === 'шт' ? pack && pack.pcs : u === 'л' || u === 'мл' ? pack && (pack.ml || pack.g) : pack && (pack.g || pack.ml);
        return have > 0 ? (p * want) / have : p;
      }
      case 'шт': {
        if (spec.can) return pack && pack.pcs > 1 ? p / pack.pcs : p; // a can/loaf/pack is the unit
        if (pack && pack.pcs > 0) return p / pack.pcs;
        const g = spec.piece || 100;
        if (c.perKg > 0) return (c.perKg * g) / 1000; // sold by weight: the price of one average piece
        if (pack && pack.g) return (p * g) / pack.g; // a bag that holds several pieces
        return p; // one piece
      }
      case 'пуч': {
        const g = spec.piece || 50;
        if (c.perKg > 0) return (c.perKg * g) / 1000;
        if (pack && pack.g) return (p * g) / pack.g;
        return p;
      }
      default: return p;
    }
  };
  const price = round2(conv(c0, c0.price));
  // a weighted item quotes one shelf step (300 g of cheese), so its old price has to be rescaled the same way
  let cOld = c0;
  if (c0.old > c0.price && c0.perKg > 0) cOld = { ...c0, perKg: (c0.old * c0.perKg) / c0.price };
  if (c0.old > c0.price && c0.perL > 0) cOld = { ...c0, perL: (c0.old * c0.perL) / c0.price };
  const old = c0.old > c0.price ? round2(conv(cOld, c0.old)) : 0;
  return { price, old, pack };
}

// words that only describe the pack, not the product
const PACK_WORDS = new Set(['пак', 'пач', 'бут', 'банк', 'упак', 'фас']);

/** Candidates that really are the product we asked for, with their price per catalogue unit. */
function filterCands(cands, spec, query) {
  const st = stems(query);
  if (!st.length) return [];
  const neg = negatives(spec, query);
  // the shop sells it under the plain name ("Томаты", "Молоко 900мл"): nothing but the name and the pack
  const canon = stems(spec.q[0]);
  const out = [];
  for (const c of cands) {
    if (!(c.price > 0) || c.inStock === false) continue;
    const name = norm(c.name);
    const words = name.split(' ');
    if (!st.every((s) => words.some((w) => w.startsWith(s)))) continue;
    if (!st.some((x) => words.slice(0, 3).some((w) => w.startsWith(x)))) continue; // the product must be named at the start
    // a negative is the beginning of a word ("заморож" -> "замороженный"), a whole word when it ends with "=",
    // or a phrase ("хот-дог", "су вид"); "быстро-" compounds are also checked without the prefix
    if (neg.some((n) => {
      if (n.endsWith('=')) return words.includes(n.slice(0, -1));
      if (n.includes(' ')) return name.includes(n);
      return words.some((w) => w.startsWith(n) || (w.length > 7 && w.startsWith('быстро') && w.slice(6).startsWith(n)));
    })) continue;
    const u = toUnit(c, spec);
    if (!(u.price > 0)) continue;
    const ratio = u.price / spec.base;
    if (ratio < 0.12 || ratio > 8) continue; // implausible for this product — likely a wrong match
    const plain = words.every((w) => /^\d/.test(w) || w.length <= 2 || PACK_WORDS.has(w) || canon.some((s) => w.startsWith(s)));
    out.push({ c, u, plain });
  }
  return out;
}

/**
 * Best live candidate for a catalogue product, or null.
 * "Milk" means the plain product a thrifty shopper buys: the one sold under the
 * plain name if it is not overpriced, otherwise the one closest to the lower
 * third of the price range.
 */
function choose(scored, spec) {
  if (!scored.length) return null;
  const sorted = scored.map((x) => x.u.price).sort((a, b) => a - b);
  const typical = sorted[Math.floor((sorted.length - 1) * 0.3)];
  for (const x of scored) {
    const pk = x.u.pack;
    // closeness to the typical price matters most; a long name (a flavoured or processed product) only breaks ties
    x.score = 100 - Math.min(60, Math.abs(Math.log(x.u.price / typical)) * 40) - Math.min(12, x.c.name.length / 6);
    if (spec.unit === 'уп' && spec.pack) {
      const want = spec.pack[0] * (spec.pack[1] === 'кг' || spec.pack[1] === 'л' ? 1000 : 1);
      const have = spec.pack[1] === 'шт' ? pk && pk.pcs : spec.pack[1] === 'л' ? pk && (pk.ml || pk.g) : pk && pk.g;
      x.score -= have ? Math.min(60, Math.abs(Math.log(have / want)) * 50) : 25;
    } else if ((spec.unit === 'кг' || spec.unit === 'л') && pk) {
      const have = spec.unit === 'кг' ? pk.g : pk.ml || pk.g;
      if (have) x.score -= Math.min(20, Math.abs(Math.log(have / 1000)) * 10);
    } else if (spec.unit === 'шт' && !spec.can && spec.piece && pk && pk.g) {
      x.score -= Math.min(40, Math.abs(Math.log(pk.g / spec.piece)) * 20); // prefer single pieces over bags
    }
    if (x.c.perKg > 0 || x.c.perL > 0) x.score += 5;
    // the plain product is what a thrifty shopper buys — unless the shop prices it above the usual level
    if (x.plain && x.u.price <= typical * 1.05) x.score += 25;
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  return { name: top.c.name, price: top.u.price, old: top.u.old, packPrice: round2(top.c.price), source: top.c.url || '' };
}

function pick(cands, spec, query) {
  return choose(filterCands(cands, spec, query), spec);
}

async function req(url, { method = 'GET', headers = {}, body, accept = '*/*', timeout = TIMEOUT_MS } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'ru-RU,ru;q=0.9', ...headers },
      ...(body ? { body } : {}),
    });
    const text = await res.text();
    return { status: res.status, type: res.headers.get('content-type') || '', text, headers: res.headers };
  } catch (e) {
    return { status: 0, type: '', text: '', error: String(e && e.name === 'AbortError' ? 'timeout' : e) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- adapters
/** Магнит: public webgate v2 JSON search (prices in kopecks). */
async function magnitSearch(query) {
  const url = 'https://magnit.ru/webgate/v2/goods/search';
  const r = await req(url, {
    method: 'POST',
    accept: 'application/json, text/plain, */*',
    headers: { 'Content-Type': 'application/json', Origin: 'https://magnit.ru', Referer: 'https://magnit.ru/' },
    body: JSON.stringify({
      term: query,
      pagination: { limit: 24, offset: 0 },
      sort: { order: 'desc', type: 'popularity' },
      storeCode: MAGNIT_STORE,
      storeType: '1',
      catalogType: '1',
      includeAdultGoods: true,
    }),
  });
  const cands = [];
  const cardOnly = [];
  let all = [];
  if (r.status === 200) {
    try {
      all = JSON.parse(r.text).items || [];
      for (const it of all) {
        const price = kop(it.price);
        if (!price) continue;
        // "По карте": the shop shows the loyalty-card price only, the everyday one is not published
        if ((Array.isArray(it.badges) ? it.badges : []).some((b) => b && (String(b.id) === '3' || /по карте/i.test(String(b.text || ''))))) { cardOnly.push(it.name); continue; }
        const w = it.weighted && it.weighted.isWeighted ? it.weighted : null;
        cands.push({
          name: it.name || '',
          price,
          old: kop(it.promotion && it.promotion.oldPrice) || 0,
          perKg: w ? kop(w.unitPrice) || 0 : 0,
          inStock: it.isMissing !== true && !(typeof it.quantity === 'number' && it.quantity <= 0),
          url,
        });
      }
    } catch { /* not JSON */ }
  }
  return { cands, attempts: [{ url, kind: 'json', status: r.status, type: r.type, bytes: r.text.length, candidates: cands.length, error: r.error, ...(cardOnly.length ? { cardOnly: cardOnly.slice(0, 12) } : {}), raw: all.length ? JSON.stringify(all.slice(0, 3).map((it) => ({ name: it.name, price: it.price, promotion: it.promotion, weighted: it.weighted, quantity: it.quantity, isMissing: it.isMissing, badges: (it.badges || []).map((b) => ({ id: b.id, text: b.text })) }))).slice(0, RAW_LEN) : '' }] };
}

/** Ашан: POST /v1/search (prices in roubles). */
async function auchanSearch(query) {
  const url = `https://www.auchan.ru/v1/search?merchantId=${AUCHAN_MERCHANT}&page=1&perPage=60`;
  const r = await req(url, {
    method: 'POST',
    accept: 'application/json, text/plain, */*',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.auchan.ru', Referer: 'https://www.auchan.ru/' },
    body: JSON.stringify({ query }),
  });
  const cands = [];
  const products = [];
  if (r.status === 200) {
    try {
      const groups = JSON.parse(r.text).items || [];
      for (const g of groups) {
        if (Array.isArray(g.products)) products.push(...g.products);
        else if (g && (g.code || g.name)) products.push(g);
      }
      for (const p of products) {
        const rawPrice = num(p.price && p.price.value);
        if (!rawPrice) continue;
        const rawOld = num(p.oldPrice && p.oldPrice.value) || 0;
        // "Карта АШАН": price.value is the card price, the everyday one is oldPrice.value
        const card = (p.discount && p.discount.is_pl_discount === true)
          || (Array.isArray(p.badges) ? p.badges.some((b) => b && b.code === 'discount' && b.meta && b.meta.is_pl_discount === true) : false);
        const price = card ? (rawOld >= rawPrice ? rawOld : null) : rawPrice;
        if (!price) continue;
        const per = String((p.price && p.price.per) || 'item');
        cands.push({
          name: p.name || '',
          size: p.package_display || '',
          price,
          old: !card && rawOld > rawPrice ? rawOld : 0,
          perKg: per === 'weight_100g' ? price * 10 : per === 'kg' || per === 'weight_kg' ? price : 0,
          inStock: !(p.stock && p.stock.not_available),
          url,
        });
      }
    } catch { /* not JSON */ }
  }
  const attempts = [{ url, kind: 'json', status: r.status, type: r.type, bytes: r.text.length, candidates: cands.length, error: r.error, raw: products.length ? JSON.stringify(products[0]).slice(0, RAW_LEN) : '' }];
  if (!cands.length && r.status !== 200) {
    // the API is behind a WAF from here — try what the public search page publishes
    const page = `https://www.auchan.ru/search/?text=${encodeURIComponent(query)}`;
    const h = await req(page, { accept: 'text/html,application/xhtml+xml' });
    const out = [];
    for (const b of htmlBlocks(h.text)) {
      try { collectGeneric(JSON.parse(b), out); } catch { /* skip */ }
    }
    attempts.push({ url: page, kind: 'html', status: h.status, type: h.type, bytes: h.text.length, candidates: out.length, error: h.error });
    return { cands: out.map((c) => ({ ...c, url: page })), attempts };
  }
  return { cands, attempts };
}

function nextData(html) {
  const m = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html || '');
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

/** Глобус: Next.js SSR search page, catalog state in __NEXT_DATA__ (kopecks). */
async function globusSearch(query) {
  const url = `https://www.globus.ru/search?q=${encodeURIComponent(query)}`;
  const r = await req(url, { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' });
  const cands = [];
  let items = null;
  if (r.status === 200) {
    const nd = nextData(r.text);
    const queries = nd && nd.props && nd.props.pageProps && nd.props.pageProps.dehydratedState && nd.props.pageProps.dehydratedState.queries;
    const q = Array.isArray(queries) ? queries.find((x) => Array.isArray(x.queryKey) && x.queryKey[0] === 'catalog-search-result') : null;
    const page = q && q.state && q.state.data && Array.isArray(q.state.data.pages) ? q.state.data.pages[0] : null;
    items = page && page.data && page.data.products && page.data.products.items;
    for (const it of Array.isArray(items) ? items : []) {
      const pr = it.price_representation || {};
      const main = kop(pr.main_value != null ? pr.main_value : it.price);
      const add = kop(pr.additional_value != null ? pr.additional_value : it.cost);
      // "Мой Глобус": the card price is the main one, the everyday price is in cost/additional_value
      const card = globusCard(it, pr);
      const price = card ? add : main;
      if (!price) continue;
      const name = [it.name_optional, it.name_required].filter(Boolean).join(' ') || it.name || '';
      cands.push({
        name,
        size: it.weight_text || '',
        price,
        old: !card && add && add > main ? add : 0,
        inStock: it.active !== false && !(typeof it.quantity_max === 'number' && it.quantity_max <= 0),
        url,
      });
    }
  }
  return { cands, attempts: [{ url, kind: 'html', status: r.status, type: r.type, bytes: r.text.length, candidates: cands.length, error: r.error, raw: Array.isArray(items) && items.length ? JSON.stringify(items[0]).slice(0, RAW_LEN) : '' }] };
}

const flatText = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(flatText).join(' ') : '').toLowerCase();
function globusCard(it, pr) {
  for (const c of Array.isArray(pr.comments) ? pr.comments : []) {
    const t = flatText(c);
    if (t.includes('без карты') || t.includes('по карте')) return true;
  }
  for (const b of Array.isArray(it.badges) ? it.badges : []) if (b && flatText(b.additional_text).includes('по карте')) return true;
  for (const p of Array.isArray(it.promotions) ? it.promotions : []) if (p && p.type === 1) return true;
  for (const v of Array.isArray(it.visual_objects) ? it.visual_objects : []) if (v && v.external_id === 'loyalty_card_discount') return true;
  return false;
}

function collect(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 16) return;
  if (Array.isArray(node)) {
    for (const x of node) collect(x, out, depth + 1);
    return;
  }
  const name = typeof node.name === 'string' && node.name.length > 2 ? node.name : null;
  if (name) {
    const pr = node.price;
    let price = null;
    let old = 0;
    if (typeof pr === 'number' || typeof pr === 'string') price = num(pr);
    else if (pr && typeof pr === 'object') {
      price = num(pr.current != null ? pr.current : pr.value != null ? pr.value : pr.price);
      old = num(pr.old != null ? pr.old : pr.base != null ? pr.base : pr.regular) || 0;
    }
    if (price) out.push({ name, price, old, url: typeof node.url === 'string' ? node.url : '' });
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') collect(v, out, depth + 1);
  }
}

/** Items of the VkusVill MCP answer: price.current is the everyday price, unit "кг" means the price is per kilo. */
function vkusvillItems(data) {
  const items = data && data.data && Array.isArray(data.data.items) ? data.data.items : Array.isArray(data && data.items) ? data.items : [];
  const out = [];
  const infos = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const name = typeof it.name === 'string' ? it.name : '';
    const pr = it.price && typeof it.price === 'object' ? it.price : null;
    let price = pr ? num(pr.current != null ? pr.current : pr.value) : num(it.price);
    let old = (pr ? num(pr.old) : 0) || 0;
    // "По карте лояльности": current is the card price, the everyday one is the crossed-out price
    const info = pr && typeof pr.discount_info === 'string' ? pr.discount_info : '';
    if (info) infos.push(info);
    if (/карт/i.test(info)) {
      price = old >= price ? old : null;
      old = 0;
    }
    if (!name || !(price > 0)) continue;
    const w = it.weight && typeof it.weight === 'object' ? it.weight : null;
    let size = '';
    if (w && Number(w.value) > 0) {
      const v = Number(w.value);
      const u = String(w.unit || '').toLowerCase();
      if (u === 'кг') size = `${v * 1000} г`;
      else if (u === 'г') size = `${v} г`;
      else if (u === 'л') size = `${v * 1000} мл`;
      else if (u === 'мл') size = `${v} мл`;
      else if (u === 'шт') size = `${v} шт`;
    }
    out.push({
      name,
      size,
      price,
      old: old > price ? old : 0,
      perKg: String(it.unit || '').toLowerCase() === 'кг' ? price : 0,
      url: typeof it.url === 'string' ? it.url : '',
    });
  }
  out.discounts = [...new Set(infos)]; // what the chain says about its discounts (diagnostics)
  return out;
}

function parseMcp(text) {
  const bodies = [];
  if (/^\s*[{[]/.test(text)) bodies.push(text);
  for (const line of text.split('\n')) {
    const m = /^data:\s*(.+)$/.exec(line.trim());
    if (m) bodies.push(m[1]);
  }
  for (const b of bodies) {
    try {
      const j = JSON.parse(b);
      const content = j && j.result && j.result.content;
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        if (typeof c.text !== 'string') continue;
        let data = null;
        try { data = JSON.parse(c.text); } catch { continue; }
        const out = vkusvillItems(data);
        if (out.length) return out;
        const generic = [];
        collect(data, generic); // the answer changed its shape — take whatever looks like a product
        if (generic.length) return generic;
      }
    } catch { /* next body */ }
  }
  return [];
}

const RAW_LEN = 1600;
function mcpBody(text) {
  const bodies = [];
  if (/^\s*[{[]/.test(text)) bodies.push(text);
  for (const line of text.split('\n')) {
    const m = /^data:\s*(.+)$/.exec(line.trim());
    if (m) bodies.push(m[1]);
  }
  for (const b of bodies) {
    try { return JSON.parse(b); } catch { /* next */ }
  }
  return null;
}

function mcpRaw(text) {
  const body = mcpBody(text);
  const content = body && body.result && body.result.content;
  for (const c of Array.isArray(content) ? content : []) {
    if (typeof c.text !== 'string') continue;
    try {
      const data = JSON.parse(c.text);
      const items = data && data.data && Array.isArray(data.data.items) ? data.data.items : Array.isArray(data && data.items) ? data.items : null;
      if (items && items.length) return JSON.stringify(items.slice(0, 10).map((it) => ({ name: it.name, price: it.price, unit: it.unit, weight: it.weight }))).slice(0, RAW_LEN * 2);
    } catch { /* next */ }
  }
  return '';
}

const MCP_HEADERS = { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-03-26' };
let vkusvillSession = { id: '', until: 0, opening: null };

/** One MCP session per instance, shared by all concurrent lookups. */
async function vkusvillOpen() {
  if (vkusvillSession.id && vkusvillSession.until > Date.now()) return vkusvillSession.id;
  if (!vkusvillSession.opening) {
    const opening = (async () => {
      const url = 'https://mcp.vkusvill.ru/mcp';
      const init = await req(url, {
        method: 'POST',
        accept: 'application/json, text/event-stream',
        headers: MCP_HEADERS,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'legkost', version: '1.0' } } }),
      });
      const sid = init.headers && init.headers.get ? init.headers.get('mcp-session-id') : '';
      if (init.status !== 200 || !sid) return '';
      await req(url, {
        method: 'POST',
        accept: 'application/json, text/event-stream',
        headers: { ...MCP_HEADERS, 'Mcp-Session-Id': sid },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      });
      vkusvillSession.id = sid;
      vkusvillSession.until = Date.now() + 10 * 60 * 1000;
      return sid;
    })();
    vkusvillSession.opening = opening;
    opening.catch(() => {}).finally(() => { if (vkusvillSession.opening === opening) vkusvillSession.opening = null; });
  }
  return vkusvillSession.opening;
}

// The full answer carries composition, nutrition and pictures for every item (100+ KB for ten items);
// the price fields are all that is needed. The server documents mode: full | short | custom.
const VV_FIELDS = ['name', 'price', 'unit', 'weight', 'url'];
let vkusvillMode = 'custom';
// the chain publishes its limit in the answer headers: 60 requests a minute
const vkusvillRate = { remaining: Infinity, until: 0 };
function vkusvillRateSeen(headers) {
  const raw = headers && headers.get ? headers.get('x-ratelimit-remaining') : null;
  if (raw === null || raw === '') return; // no header — nothing is known about the limit
  const rem = Number(raw);
  if (!Number.isFinite(rem)) return;
  const reset = Number(headers.get('x-ratelimit-reset'));
  vkusvillRate.remaining = rem;
  vkusvillRate.until = Date.now() + (Number.isFinite(reset) && reset > 0 ? Math.min(reset, 60) * 1000 : 60000);
}

async function vkusvillCall(query, mode = vkusvillMode) {
  const sid = await vkusvillOpen();
  return req('https://mcp.vkusvill.ru/mcp', {
    method: 'POST',
    accept: 'application/json, text/event-stream',
    headers: { ...MCP_HEADERS, ...(sid ? { 'Mcp-Session-Id': sid } : {}) },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'vkusvill_products_search', arguments: { q: query, mode, ...(mode === 'custom' ? { fields: VV_FIELDS } : {}), limit: 10, page: 1, vvonly: 0 } },
    }),
  });
}

/** True when the server answered with a result (even an empty one), false when it refused the call. */
function mcpAnswered(text) {
  const body = mcpBody(text);
  if (!body || body.error) return false;
  for (const c of body.result && Array.isArray(body.result.content) ? body.result.content : []) {
    if (typeof c.text !== 'string') continue;
    try { if (JSON.parse(c.text).ok === true) return true; } catch { /* not JSON */ }
  }
  return false;
}

/** ВкусВилл: the chain's public MCP server (no auth), JSON-RPC over streamable HTTP. */
async function vkusvillSearch(query) {
  const url = 'https://mcp.vkusvill.ru/mcp';
  if (vkusvillRate.remaining <= 0 && Date.now() < vkusvillRate.until) {
    // this minute's requests are used up: the rest of the list is priced from the catalogue
    return { cands: [], limited: true, attempts: [{ url, kind: 'mcp', mode: vkusvillMode, status: 0, note: 'rate limit: 60 requests a minute' }] };
  }
  let mode = vkusvillMode;
  let r = await vkusvillCall(query, mode);
  vkusvillRateSeen(r.headers);
  if (r.status === 400 || r.status === 404) {
    // the session may have expired on the server side — start a new one and try once more
    vkusvillSession = { id: '', until: 0, opening: null };
    r = await vkusvillCall(query, mode);
    vkusvillRateSeen(r.headers);
  }
  let cands = r.status === 200 ? parseMcp(r.text) : [];
  if (mode === 'custom' && r.status === 200 && !cands.length && !mcpAnswered(r.text)) {
    // the server did not accept the short answer — ask for the full one, and from now on
    vkusvillMode = 'full';
    mode = 'full';
    r = await vkusvillCall(query, 'full');
    vkusvillRateSeen(r.headers);
    cands = r.status === 200 ? parseMcp(r.text) : [];
  }
  const discounts = Array.isArray(cands.discounts) ? cands.discounts : [];
  const rate = r.headers && r.headers.get ? { limit: r.headers.get('x-ratelimit-limit'), remaining: r.headers.get('x-ratelimit-remaining'), reset: r.headers.get('x-ratelimit-reset') } : null;
  const attempts = [{ url, kind: 'mcp', mode, status: r.status, type: r.type, bytes: r.text.length, candidates: cands.length, error: r.error, ...(rate && rate.limit ? { rate } : {}), note: r.status !== 200 ? r.text.slice(0, 300) : (cands.length ? '' : r.text.slice(0, 300)), ...(discounts.length ? { discounts } : {}), raw: r.status === 200 ? mcpRaw(r.text) : '' }];
  if (!cands.length && r.status !== 200) {
    // the MCP call itself failed: fall back to the public search page (JSON-LD / __NEXT_DATA__)
    const page = `https://vkusvill.ru/search/?q=${encodeURIComponent(query)}`;
    const h = await req(page, { accept: 'text/html,application/xhtml+xml' });
    const out = [];
    for (const b of htmlBlocks(h.text)) {
      try { collect(JSON.parse(b), out); } catch { /* skip */ }
    }
    cands = out;
    attempts.push({ url: page, kind: 'html', status: h.status, type: h.type, bytes: h.text.length, candidates: cands.length, error: h.error });
  }
  return { cands: cands.map((c) => ({ ...c, url: c.url || url })), attempts };
}

// ------------------------------------------------- generic fallback adapter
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

function collectGeneric(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14) return;
  if (Array.isArray(node)) {
    for (const x of node) collectGeneric(x, out, depth + 1);
    return;
  }
  const name = nameOf(node);
  if (name) {
    const pr = readPrices(node);
    if (pr) out.push({ name, ...pr });
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') collectGeneric(v, out, depth + 1);
  }
}

function htmlBlocks(html) {
  const blocks = [];
  const reLd = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = reLd.exec(html || ''))) blocks.push(m[1]);
  const reNext = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = reNext.exec(html || ''))) blocks.push(m[1]);
  return blocks;
}

/** Any chain without a dedicated adapter: JSON endpoints, then the search page. */
async function genericSearch(store, query) {
  const q = encodeURIComponent(query);
  const urls = [...(store.json || []).map((f) => [f(q), 'json']), [store.page(q), 'html']];
  const attempts = [];
  for (const [url, kind] of urls) {
    const r = await req(url, { accept: kind === 'json' ? 'application/json, text/plain;q=0.8' : 'text/html,application/xhtml+xml' });
    const cands = [];
    if (r.status === 200 && r.text) {
      if (kind === 'json') {
        try { collectGeneric(JSON.parse(r.text), cands); } catch { for (const b of htmlBlocks(r.text)) { try { collectGeneric(JSON.parse(b), cands); } catch { /* skip */ } } }
      } else {
        for (const b of htmlBlocks(r.text)) {
          try { collectGeneric(JSON.parse(b), cands); } catch { /* skip */ }
        }
      }
    }
    attempts.push({ url, kind, status: r.status, type: r.type, bytes: r.text.length, candidates: cands.length, error: r.error });
    if (cands.length) return { cands: cands.map((c) => ({ ...c, url })), attempts };
  }
  return { cands: [], attempts };
}

// ------------------------------------------------------------------ lookup
async function lookup(storeId, id, diag, wantRaw = false, noCache = false) {
  const store = STORES[storeId];
  const spec = SPEC[id];
  const key = `${storeId}:${id}`;
  const hit = noCache ? null : cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) return hit.v;

  const h = health.get(storeId);
  const skipLive = store.live === false || (h && h.until > Date.now());
  const attempts = [];
  const tried = [];
  let found = null;
  let lastCands = null;
  let limited = false;
  if (!skipLive) {
    // the wordings are asked in order of preference and the search stops at the first one the shop has an
    // answer for: "Филе индейки" first, the broader "Индейка" only when there is no fillet
    for (const query of spec.q) {
      tried.push(query);
      const release = await acquire(storeId);
      let res;
      try { res = await (store.search ? store.search(query) : genericSearch(store, query)); } finally { release(); }
      attempts.push(...res.attempts);
      lastCands = res.cands;
      if (res.limited) { limited = true; break; }
      found = pick(res.cands, spec, query);
      if (found) break;
    }
    if (!wantRaw) for (const a of attempts) delete a.raw;
  }
  if (diag) {
    diag.push({
      id,
      query: tried.join(' | ') || (store.live === false ? '(пропущено: онлайн-цен нет)' : '(пропущено: сайт недоступен)'),
      unit: spec.unit,
      attempts,
      found: found ? { name: found.name, price: found.price, old: found.old, pack: found.packPrice } : null,
      ...(lastCands ? { candidates: lastCands.slice(0, 12).map((c) => ({ name: c.name, price: round2(c.price), old: round2(c.old || 0), perKg: round2(c.perKg || 0), inStock: c.inStock !== false })) } : {}),
    });
  }

  const answered = attempts.some((a) => a.status === 200);
  const via = found ? 'live' : store.live === false ? 'no_live_source' : limited ? 'rate_limited' : skipLive ? 'unreachable' : answered ? 'not_found' : 'unreachable';
  const value = found
    ? { id, query: tried[0], name: found.name, price: found.price, old: found.old, pack: found.packPrice, unit: spec.unit, live: true, source: found.source, via }
    : { id, query: spec.q[0], name: '', price: 0, old: 0, pack: 0, unit: spec.unit, live: false, source: '', via };

  // remember chains that are down so the next request does not burn the time budget on them
  // (a chain that limited the number of requests is not down: it is left alone until its minute is over)
  if (!skipLive && !limited) {
    if (answered) health.set(storeId, { fail: 0, until: 0 });
    else {
      const fail = (h ? h.fail : 0) + 1;
      health.set(storeId, { fail, until: fail >= 4 ? Date.now() + 10 * 60 * 1000 : 0 });
    }
  }
  if (!noCache) cache.set(key, { t: Date.now(), v: value });
  return value;
}

async function pool(ids, worker, deadline) {
  const out = new Array(ids.length);
  let i = 0;
  const run = async () => {
    while (i < ids.length) {
      const idx = i++;
      if (Date.now() > deadline) {
        const spec = SPEC[ids[idx]];
        out[idx] = { id: ids[idx], query: spec.q[0], name: '', price: 0, old: 0, pack: 0, unit: spec.unit, live: false, source: '', via: 'unreachable' };
        continue;
      }
      out[idx] = await worker(ids[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, run));
  return out;
}

// ----------------------------------------------------------------- handler
export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const storeId = url.searchParams.get('store') || 'magnit';
  const debug = url.searchParams.get('debug') === '1';
  const store = STORES[storeId];
  if (!store) {
    res.status(400).json({ error: 'unknown_store', stores: Object.keys(STORES) });
    return;
  }

  // diagnostics: look at what a chain's endpoint actually returns
  const probe = url.searchParams.get('probe');
  if (debug && probe) {
    const out = [];
    for (const raw0 of probe.split('|').slice(0, 8)) {
      const raw = /^https?:\/\//i.test(raw0) ? raw0 : `https://${raw0}`;
      let u;
      try { u = new URL(raw); } catch { out.push({ url: raw0, error: 'bad_url' }); continue; }
      if (u.protocol !== 'https:' || !PROBE_HOSTS.has(u.hostname)) { out.push({ url: raw, error: 'host_not_allowed' }); continue; }
      if (u.hostname === 'mcp.vkusvill.ru') {
        // ?q=творог&mode=full|short|custom&fields=name,price — the official server documents three answer modes
        const q = url.searchParams.get('q') || 'творог';
        const mode = url.searchParams.get('mode') || 'full';
        const fields = (url.searchParams.get('fields') || '').split(',').map((x) => x.trim()).filter(Boolean);
        const t1 = Date.now();
        const r = await req(u.toString(), {
          method: 'POST',
          accept: 'application/json, text/event-stream',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'vkusvill_products_search', arguments: { q, mode, ...(mode === 'custom' && fields.length ? { fields } : {}), limit: 5, page: 1, vvonly: 0 } } }),
        });
        const h = r.headers;
        out.push({
          url: u.toString(), q, mode, fields, status: r.status, type: r.type, bytes: r.text.length, took: Date.now() - t1, error: r.error,
          rate: h ? { limit: h.get('x-ratelimit-limit'), remaining: h.get('x-ratelimit-remaining'), reset: h.get('x-ratelimit-reset') } : null,
          head: r.text.slice(0, 2500),
        });
        continue;
      }
      const r = await req(u.toString(), { accept: 'text/html,application/json;q=0.9,*/*;q=0.8' });
      out.push({
        url: u.toString(),
        status: r.status,
        type: r.type,
        bytes: r.text.length,
        error: r.error,
        markers: { next: /__NEXT_DATA__/.test(r.text), ld: /application\/ld\+json/.test(r.text), prices: (r.text.match(/\d+[.,]\d{2}\s*(₽|руб)/gi) || []).slice(0, 12) },
        head: r.text.replace(/\s+/g, ' ').slice(0, 900),
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ probe: out });
    return;
  }

  const t0 = Date.now();
  const raw = (url.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean);
  let ids = raw.filter((id) => Object.prototype.hasOwnProperty.call(SPEC, id));
  if (!ids.length) ids = Object.keys(SPEC);
  ids = [...new Set(ids)].slice(0, MAX_IDS);

  const diag = debug ? [] : null;
  const deadline = Date.now() + BUDGET_MS;
  const wantRaw = url.searchParams.get('raw') === '1';
  const noCache = url.searchParams.get('fresh') === '1';
  const items = await pool(ids, (id) => lookup(storeId, id, diag, wantRaw, noCache), deadline);
  const live = items.filter((x) => x.live).length;
  // why there are no live prices: the chain has no readable source / the site did not answer / nothing matched
  const reason = live > 0 ? '' : items.some((x) => x.via === 'rate_limited') ? 'rate_limited' : items.some((x) => x.via === 'not_found') ? 'not_found' : items.some((x) => x.via === 'unreachable') ? 'unreachable' : 'no_live_source';
  for (const x of items) delete x.via;

  res.setHeader('Cache-Control', url.searchParams.get('fresh') === '1'
    ? 'no-store'
    : 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
  res.status(200).json({
    store: storeId,
    storeName: store.name,
    site: store.site,
    updated: new Date().toISOString(),
    source: live === 0 ? 'model' : live === items.length ? 'live' : 'mixed',
    live,
    total: items.length,
    reason,
    took: Date.now() - t0,
    items,
    ...(debug ? { diagnostics: diag } : {}),
  });
}

export const __test = { SPEC, GLOBAL_NEG, STORES, parsePack, toUnit, pick, filterCands, choose, stems, negatives, vkusvillReset: () => { vkusvillMode = 'custom'; vkusvillSession = { id: '', until: 0, opening: null }; vkusvillRate.remaining = Infinity; vkusvillRate.until = 0; }, magnitSearch, auchanSearch, globusSearch, vkusvillSearch, vkusvillItems, parseMcp, genericSearch };
