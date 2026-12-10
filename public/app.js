// Лёгкость — view layer. All domain logic (pricing, quiz state machine, menu
// generation, budget, swipe deck, search) lives in the Rust/WASM engine; this
// file only renders it and forwards user input.

import {
  icon, kitchenArt, STORE_MARK, LIVE_STORES, HINT, SOON, FAMILY_PRESETS, PANTRY_TABS, PANTRY_CAT,
  SYNONYMS, CROSS_ALLERGY, DAY_SHORT, MEAL,
} from './ui.js';

const LS_KEY = 'legkost:v1';
const REQUIRED = ['meals', 'days', 'technique', 'diet', 'allergies'];
const LIVE = new Set(LIVE_STORES);
const LOCAL_IMAGES = new Set((window.LEGKOST_IMAGES && window.LEGKOST_IMAGES.dishes) || []);
const GENITIVE = { breakfast: 'завтрака', lunch: 'обеда', dinner: 'ужина', snack: 'перекуса' };
const TABS = [['plan', 'План', 'calendar'], ['swipe', 'Знакомство', 'heart'], ['shop', 'Покупки', 'cart'], ['prices', 'Цены', 'tag'], ['profile', 'Профиль', 'user']];
const STAGES = [
  'Смотрим скидки недели…',
  'Подбираем рецепты…',
  'Считаем корзину…',
  'Сверяем с бюджетом…',
  'Собираем план…',
];
const HERO_PHOTOS = [
  ['syrniki', 'syrniki', '🥞'], ['avokado_tost', 'avocado toast', '🥑'],
  ['pasta_losos', 'salmon pasta', '🍝'], ['kotlety_grechka', 'chicken cutlets', '🍗'],
];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'];
const WEEKEND = ['Сб', 'Вс'];
const ALL_DAYS = [...WEEKDAYS, ...WEEKEND];

const app = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');
const toastRoot = document.getElementById('toast-root');

let eng = null;            // wasm module
let META = null;           // { steps, stores, recipes, products }
let STEP = null;           // current quiz step state
let PLAN = null;           // last PlanResult
let SCREEN = 'hero';       // hero | quiz | loading | app
let TAB = 'plan';          // plan | swipe | shop | prices | profile
let SWIPE_MODE = 'deck';   // deck | saved
let ANIMATE_STEP = false;
let CHECKED = {};          // product id -> bought
let ANS = {};              // raw quiz answers
let LIKED = new Set();
let REJECTED = new Set();
let PLUS = false;
let QUIZ_DONE = false;
let SEARCH = {};           // per-step search query
let PANTRY_TAB = 'all';
let BUDGET_EDIT = false;   // manual budget entry is open
let INTRO = false;         // floating "Отлично" on the first result screen
let INTRO_SEEN = false;
let PRICE = { state: 'idle', live: 0, total: 0, store: null, updated: null };
let DECK = [];
let DECK_LOADED = false;
let PRICE_QUERY = '';
let OPEN_PRODUCT = null;
let MATRIX = null;
let COOK = null;

// ---------------------------------------------------------------- utilities
const J = (s) => { try { return JSON.parse(s); } catch { return null; } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
// the rouble sign never wraps away from the number (non-breaking space)
const rub = (n) => `${nf0.format(Math.round(Number(n) || 0))}\u00A0₽`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();

function plural(n, one, few, many) {
  const m10 = n % 10; const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}
function qtyText(q, unit) {
  q = Number(q) || 0;
  if (unit === 'г' && q >= 1000) return `${nf2.format(q / 1000)} кг`;
  if (unit === 'мл' && q >= 1000) return `${nf2.format(q / 1000)} л`;
  return `${nf2.format(q)} ${unit}`;
}
function seedOf(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h) % 9999;
}
// Dish photo: a file from the repository when there is one, otherwise the
// image generator; the emoji underneath is the fallback for both.
function dishImg(id, key, emoji, w = 640, h = 480, cls = '') {
  const k = key || id;
  const src = LOCAL_IMAGES.has(id)
    ? `/img/dishes/${id}.jpg`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(`${k}, simple home cooked dish, appetizing, top view, soft natural light, food photography, no text, no watermark`)}?width=${w}&height=${h}&nologo=true&seed=${seedOf(k)}`;
  return `<span class="ph ${cls}"><span class="ph__e" aria-hidden="true">${emoji || '🍽️'}</span><img loading="lazy" decoding="async" alt="" src="${esc(src)}" onload="this.classList.add('ok')"></span>`;
}
// AI images are progressive enhancement: if the generator is unreachable the
// <img> is removed and the emoji fallback underneath shows through.
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t && t.tagName === 'IMG') t.remove();
}, true);
// images that were already in the cache do not fire "load" again after a re-render
function hydrateImages() {
  for (const img of document.querySelectorAll('.ph img:not(.ok)')) {
    if (img.complete && img.naturalWidth > 0) img.classList.add('ok');
  }
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function parseArr(v) { return Array.isArray(v) ? v : []; }
function answer(key, fallback) {
  const raw = ANS[key];
  if (raw === undefined) return fallback;
  const v = J(raw);
  return v === null ? fallback : v;
}
function storeId() { return answer('store', 'magnit'); }
function storeName(id = storeId()) { return (META.stores.find((s) => s.id === id) || {}).name || id; }
function familyFactor() {
  const e = answer('eaters', { adults: 1, children: 0, servings: 1 });
  let f = (e.adults + 0.6 * e.children) * e.servings;
  if (parseArr(answer('diet', [])).includes('small_portions')) f *= 0.75;
  return f;
}

function syncState() {
  const st = J(eng.state()) || {};
  ANS = st.answers || {};
  LIKED = new Set(st.liked || []);
  REJECTED = new Set(st.rejected || []);
  PLUS = !!st.plus;
  QUIZ_DONE = !!st.quiz_done;
  return st;
}
function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      engine: J(eng.state()), checked: CHECKED, plan: PLAN, tab: TAB, screen: SCREEN === 'loading' ? 'app' : SCREEN,
      introSeen: INTRO_SEEN,
    }));
  } catch { /* private mode */ }
}

// ------------------------------------------------------------------- boot
async function boot() {
  try {
    const mod = await import('./engine/legkost_engine.js');
    await mod.default();
    eng = mod;
    META = J(eng.meta());
  } catch (e) {
    const hint = document.getElementById('boot-hint');
    if (hint) {
      hint.className = 'boot__hint err';
      hint.textContent = 'Не удалось загрузить движок (WASM).\nЗапусти сборку: npm run build';
    }
    console.error(e);
    return;
  }
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { saved = null; }
  if (saved && saved.engine) {
    STEP = J(eng.restore(JSON.stringify(saved.engine)));
    CHECKED = saved.checked || {};
    PLAN = saved.plan || null;
    TAB = saved.tab || 'plan';
    SCREEN = saved.screen || 'hero';
    INTRO_SEEN = !!saved.introSeen;
  } else {
    STEP = J(eng.step());
  }
  syncState();
  if (SCREEN === 'app' && (!QUIZ_DONE || !PLAN)) SCREEN = 'hero';
  render();
  if (SCREEN === 'app') refreshPrices(PLAN.shopping.map((i) => i.product), { silent: true });
}

function render() {
  if (SCREEN === 'hero') return renderHero();
  if (SCREEN === 'quiz') return renderQuiz();
  if (SCREEN === 'loading') return renderLoading();
  return renderApp();
}

// ------------------------------------------------------------------- hero
function renderHero() {
  const done = QUIZ_DONE && PLAN;
  const hasProgress = done || (STEP && STEP.index > 0);
  app.innerHTML = `
    <section class="hero">
      <div class="hero__brand"><span>🥗</span>Лёгкость</div>
      <div class="hero__grid">${HERO_PHOTOS.map(([id, key, e]) => dishImg(id, key, e, 480, 480, 'ph--hero')).join('')}</div>
      <h1 class="hero__title">Неделя еды под твой бюджет — за 2 минуты</h1>
      <p class="sub">Ответь на 12 вопросов — получи меню на 7 дней и список покупок по ценам твоего магазина.</p>
      <ul class="feats">
        <li><span class="feats__ic">🏷️</span><span>Цены с сайта твоего магазина</span></li>
        <li><span class="feats__ic">🧾</span><span>Меню и список покупок</span></li>
        <li><span class="feats__ic">💸</span><span>Бюджет — жёсткий лимит</span></li>
        <li><span class="feats__ic">🔥</span><span>Знакомство с блюдами</span></li>
      </ul>
      <div class="hero__actions">
        <button class="cta" data-act="start">${done ? 'Открыть мой план' : hasProgress ? 'Продолжить' : 'Начать'}</button>
        ${hasProgress ? '<button class="ghost" data-act="restart">Начать заново</button>' : ''}
      </div>
      <p class="hero__note">Без регистрации · 12 вопросов · бесплатно</p>
    </section>`;
  hydrateImages();
}

// ------------------------------------------------------------------- quiz
function stepSub(def) {
  if (def.id === 'technique') return 'Нажми на технику, которая у тебя есть, — предлагаем только то, что получится приготовить.';
  if (def.id === 'budget') return '';
  return def.subtitle;
}
function ctaLabel(def, val) {
  if (def.id === 'allergies') return 'Подтвердить и продолжить';
  if (def.id === 'budget') return 'Собрать мой план';
  if (def.id === 'dislikes' || def.id === 'pantry' || def.id === 'prefs') return parseArr(val).length ? 'Дальше' : 'Пропустить';
  return 'Дальше';
}
function canAdvance(def, val) {
  if (def.kind === 'store') return typeof val === 'string' && val.length > 0;
  if (!REQUIRED.includes(def.id)) return true;
  return parseArr(val).length > 0;
}

function renderQuiz() {
  const s = STEP;
  const def = s.def;
  let val = J(s.value);
  // an option that cannot be chosen must not stay in the answers of an old save
  if (def.id === 'prefs' && parseArr(val).some((id) => SOON[id])) {
    STEP = J(eng.set_value(s.index, JSON.stringify(parseArr(val).filter((id) => !SOON[id]))));
    syncState();
    return renderQuiz();
  }
  val = J(STEP.value);
  const pct = Math.round(((s.index + 1) / s.total) * 100);
  const ok = canAdvance(def, val);
  const sub = stepSub(def);
  app.innerHTML = `
    <div class="quiz">
      <header class="qtop">
        <div class="qtop__row">
          <button class="qback" data-act="back" ${s.index === 0 ? 'hidden' : ''} aria-label="Назад">${icon('back')}</button>
          <div class="qbrand">Лёгкость</div>
          <div class="qstep">${s.index + 1}/${s.total}</div>
        </div>
        <div class="qbar" role="progressbar" aria-label="Шаг ${s.index + 1} из ${s.total}" aria-valuenow="${s.index + 1}" aria-valuemin="1" aria-valuemax="${s.total}"><i style="width:${pct}%"></i></div>
      </header>
      <div class="qbody ${ANIMATE_STEP ? 'anim' : ''}">
        <h1 class="h1">${esc(def.title)}</h1>
        ${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
        ${POOL_STEPS.has(def.id) ? poolLine() : ''}
        ${stepBody(def, val)}
      </div>
      <footer class="qfoot">
        <button class="cta ${ok ? '' : 'cta--off'}" data-act="next" aria-disabled="${!ok}">${ctaLabel(def, val)}</button>
      </footer>
    </div>`;
  ANIMATE_STEP = false;
  if (def.kind === 'budget') updateBudgetStats();
  if (def.kind === 'calories' && val && val.mode === 'goal') syncCalRange();
  if (def.kind === 'budget' && BUDGET_EDIT) {
    const input = document.getElementById('budget-input');
    if (input) { input.focus(); input.select(); }
  }
}

// steps that show how many dishes the current answers leave
const POOL_STEPS = new Set(['technique', 'diet', 'prefs', 'dislikes']);

function stepBody(def, val) {
  switch (def.kind) {
    case 'store': return bodyStore(def, typeof val === 'string' ? val : 'magnit');
    case 'counters': return bodyCounters(val || { adults: 1, children: 0, servings: 1 });
    case 'checks': return def.id === 'meals' ? bodyMeals(def, parseArr(val)) : bodyChecks(def, parseArr(val));
    case 'days': return bodyDays(def, parseArr(val));
    case 'technique': return bodyTechnique(def, parseArr(val));
    case 'calories': return bodyCalories(def, val || { mode: 'none', target: 2000 });
    case 'budget': return bodyBudget(def, Number(val) || Number(def.default));
    default: return '';
  }
}

// How many dishes the current answers leave (the engine does the filtering).
function poolLine() {
  if (typeof eng.pool !== 'function') return '';
  const p = J(eng.pool());
  if (!p) return '';
  const meals = parseArr(answer('meals', ['breakfast', 'lunch']));
  const zero = meals.filter((m) => !((p.meals || {})[m]));
  return `
    <div class="pool" id="pool">
      <div class="pool__top">Подойдёт <b>${p.total} ${plural(p.total, 'блюдо', 'блюда', 'блюд')}</b> из ${p.all}</div>
      <div class="pool__meals">
        ${meals.map((m) => `<span class="pool__meal ${(p.meals || {})[m] ? '' : 'is-zero'}">${MEAL[m] ? MEAL[m][0] : m} <b>${(p.meals || {})[m] || 0}</b></span>`).join('')}
      </div>
      ${zero.length ? `<div class="pool__warn">Для ${zero.map((m) => GENITIVE[m] || m).join(' и ')} нет блюд по всем условиям — в плане ослабим режим питания и стиль готовки. Технику, аллергии и нелюбимые продукты не ослабляем.</div>` : ''}
    </div>`;
}

const CHECK = `<span class="opt__check">${icon('check')}</span>`;

function bodyStore(def, cur) {
  return `
    <div class="grid grid--3 stores">
      ${def.options.map((o) => {
        const m = STORE_MARK[o.id] || { t: o.label[0], bg: '#888', fg: '#fff' };
        const live = LIVE.has(o.id);
        return `
        <button class="opt store ${o.id === cur ? 'on' : ''}" data-act="pick-store" data-id="${o.id}" aria-pressed="${o.id === cur}">
          ${CHECK}
          <span class="mark" aria-hidden="true" style="--m-bg:${m.bg};--m-fg:${m.fg};--m-ring:${m.ring || 'transparent'}">${m.t}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="store__live ${live ? 'is-live' : ''}">${live ? 'цены с сайта' : 'по каталогу'}</span>
        </button>`;
      }).join('')}
    </div>
    <div class="country">
      <span class="country__k">Страна</span>
      <div class="tabs" role="group" aria-label="Страна">
        <button class="tab on" type="button" aria-pressed="true">Россия</button>
        <button class="tab" type="button" disabled>Казахстан · скоро</button>
        <button class="tab" type="button" disabled>Беларусь · скоро</button>
      </div>
    </div>
    <p class="note">${icon('info')}<span>Цены и скидки берём с официального сайта выбранной сети. Для остальных сетей считаем по каталогу — это оценка.</span></p>`;
}

function bodyCounters(v) {
  const preset = FAMILY_PRESETS.find((p) => p.adults === v.adults && p.children === v.children && p.servings === v.servings);
  const row = (key, label, hint, min, max) => `
    <div class="counter">
      <div class="counter__label">${label}<small>${hint}</small></div>
      <div class="counter__ctl">
        <button class="counter__btn" data-act="count" data-key="${key}" data-delta="-1" ${v[key] <= min ? 'disabled' : ''} aria-label="Уменьшить">${icon('minus')}</button>
        <span class="counter__val">${v[key]}</span>
        <button class="counter__btn" data-act="count" data-key="${key}" data-delta="1" ${v[key] >= max ? 'disabled' : ''} aria-label="Увеличить">${icon('plus')}</button>
      </div>
    </div>`;
  return `
    <div class="grid grid--2">
      ${FAMILY_PRESETS.map((p) => `
        <button class="opt fam ${preset === p ? 'on' : ''}" data-act="family" data-id="${p.id}" aria-pressed="${preset === p}">
          ${CHECK}
          <span class="fam__faces" aria-hidden="true">${[...p.faces].map((f) => `<span>${f}</span>`).join('')}</span>
          <span class="opt__name">${p.label}</span>
          <span class="opt__hint">${p.hint}</span>
        </button>`).join('')}
    </div>
    <div class="card counters">
      ${row('adults', 'Взрослые', 'полные порции', 1, 8)}
      ${row('children', 'Дети', 'детские порции', 0, 6)}
      ${row('servings', 'Порций на приём', 'сколько раз съедают', 1, 6)}
    </div>
    <p class="note">${icon('info')}<span>Каждое блюдо сразу считаем на всю семью: взрослый — полная порция, ребёнок — 0,6.</span></p>`;
}

function bodyMeals(def, sel) {
  return `
    <div class="grid grid--2">
      ${def.options.map((o) => {
        const on = sel.includes(o.id);
        return `
        <button class="opt opt--sq ${on ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${on}">
          ${CHECK}
          <span class="opt__ico">${o.emoji}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="opt__hint">${HINT.meals[o.id] || ''}</span>
        </button>`;
      }).join('')}
    </div>
    <div class="dayhint ${sel.length ? '' : 'is-warn'}">${sel.length ? `Планируем ${sel.length} ${plural(sel.length, 'приём', 'приёма', 'приёмов')} пищи в день` : 'Выбери хотя бы один приём пищи'}</div>`;
}

function bodyDays(def, sel) {
  const quick = [['all', 'Вся неделя', ALL_DAYS], ['weekdays', 'Будни', WEEKDAYS], ['weekend', 'Выходные', WEEKEND]];
  const is = (ids) => ids.length === sel.length && ids.every((d) => sel.includes(d));
  return `
    <div class="days">
      ${def.options.map((o) => `<button class="day ${sel.includes(o.id) ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${sel.includes(o.id)}">${esc(o.label)}</button>`).join('')}
    </div>
    <div class="tabs">
      ${quick.map(([id, label, ids]) => `<button class="tab ${is(ids) ? 'on' : ''}" data-act="days-quick" data-id="${id}">${label}</button>`).join('')}
    </div>
    <div class="dayhint ${sel.length ? '' : 'is-warn'}">${sel.length ? `Планируем ${sel.length} ${plural(sel.length, 'день', 'дня', 'дней')} на этой неделе` : 'Выбери хотя бы один день'}</div>`;
}

function bodyTechnique(def, sel) {
  const all = def.options.every((o) => sel.includes(o.id));
  return `
    <div class="grid grid--2">
      ${def.options.map((o) => `
        <button class="opt tech ${sel.includes(o.id) ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${sel.includes(o.id)}">
          ${CHECK}
          <span class="tech__art">${kitchenArt(o.id)}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="opt__hint">${HINT.technique[o.id] || ''}</span>
        </button>`).join('')}
      <button class="opt tech tech--all ${all ? 'on' : ''}" data-act="tech-all" aria-pressed="${all}">
        <span class="tech__art tech__art--dashed">${icon('plus')}</span>
        <span class="opt__name">Выбрать всё</span>
        <span class="opt__hint">${all ? 'выбрана вся техника' : 'если всё есть дома'}</span>
      </button>
    </div>`;
}

function bodyChecks(def, sel) {
  if (def.id === 'dislikes') return bodyDislikes(def, sel);
  if (def.id === 'pantry') return bodyPantry(def, sel);
  const hints = HINT[def.id] || {};
  return `
    <div class="grid grid--2">
      ${def.options.map((o) => {
        if (SOON[o.id]) {
          return `
        <button class="opt is-soon" type="button" disabled aria-disabled="true">
          <span class="opt__ico">${o.emoji}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="opt__hint">${SOON[o.id]}</span>
        </button>`;
        }
        const on = sel.includes(o.id);
        return `
        <button class="opt ${on ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${on}">
          ${CHECK}
          <span class="opt__ico">${o.emoji}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="opt__hint ${(hints[o.id] || '').length > 18 ? 'opt__hint--xs' : ''}">${esc(hints[o.id] || '')}</span>
        </button>`;
      }).join('')}
    </div>`;
}

function searchBox(id, step, placeholder) {
  const q = SEARCH[step] || '';
  return `
    <label class="search">
      ${icon('search')}
      <input id="${id}" data-step="${step}" value="${esc(q)}" placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="search">
      ${q ? `<button class="search__clear" type="button" data-act="search-clear" aria-label="Очистить">${icon('close')}</button>` : ''}
    </label>`;
}
function matches(label, q) {
  const l = norm(label);
  if (l.includes(q)) return true;
  const syn = SYNONYMS[q];
  return syn ? syn.split(' ').some((w) => l.includes(w)) : false;
}

function bodyDislikes(def, sel) {
  const q = norm(SEARCH.dislikes || '');
  const opts = q ? def.options.filter((o) => matches(o.label, q)) : def.options;
  const cross = q && !opts.length ? CROSS_ALLERGY.find((k) => k.includes(q) || q.includes(k)) : null;
  return `
    ${searchBox('step-search', 'dislikes', 'Найти продукт…')}
    ${opts.length ? `
    <div class="chips">
      ${opts.map((o) => {
        const on = sel.includes(o.id);
        return `<button class="chip ${on ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${on}"><span class="chip__ico">${o.emoji}</span><span>${esc(o.label)}</span></button>`;
      }).join('')}
    </div>` : cross ? `
    <div class="empty">
      <b>«${esc(cross)}» — это аллергия</b>
      Такие продукты исключаются на шаге «Есть аллергии?».
      <br><button class="ghost" data-act="back">${icon('back')}Вернуться к аллергиям</button>
    </div>` : `
    <div class="empty"><b>Такого продукта в списке нет</b>Пока не можем исключить его из блюд.</div>`}
    ${sel.length ? `<div class="picked">Исключено: ${sel.length}</div>` : ''}`;
}

function bodyPantry(def, sel) {
  const q = norm(SEARCH.pantry || '');
  let opts = def.options;
  if (PANTRY_TAB !== 'all') opts = opts.filter((o) => PANTRY_CAT[o.id] === PANTRY_TAB);
  if (q) opts = opts.filter((o) => matches(o.label, q));
  return `
    ${searchBox('step-search', 'pantry', 'Найти продукт')}
    <div class="tabs">
      ${PANTRY_TABS.map(([id, label]) => `<button class="tab ${PANTRY_TAB === id ? 'on' : ''}" data-act="pantry-tab" data-id="${id}">${label}</button>`).join('')}
    </div>
    ${opts.length ? `
    <div class="grid grid--4 ptiles">
      ${opts.map((o) => {
        const on = sel.includes(o.id);
        return `
        <button class="ptile ${on ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${on}">
          ${CHECK}
          <span class="ptile__ico">${o.emoji}</span>
          <span class="ptile__name">${esc(o.label)}</span>
        </button>`;
      }).join('')}
    </div>` : '<div class="empty"><b>Ничего не нашли</b>Попробуй другое слово или другую вкладку.</div>'}
    <div class="picked">${sel.length ? `Выбрано: ${sel.length} — вычтем из покупок` : 'Отметь, что уже есть — вычтем из покупок'}</div>`;
}

function calNote(target) {
  const meals = Math.max(1, parseArr(answer('meals', ['breakfast', 'lunch'])).length);
  const share = Math.round(target / meals / 10) * 10;
  return `<span>Ориентир на приём — около <b>${nf0.format(share)} ккал</b> (цель на день ÷ ${meals} ${plural(meals, 'приём', 'приёма', 'приёмов')}). Подбираем блюда ближе к нему; если подходящих мало, берём какие есть.</span>`;
}
const CAL_MIN = 1000;
const CAL_MAX = 4000;
function bodyCalories(def, v) {
  const goal = v.mode === 'goal';
  return `
    <div class="grid grid--2">
      ${def.options.map((o) => `
        <button class="opt ${v.mode === o.id ? 'on' : ''}" data-act="cal-mode" data-id="${o.id}" aria-pressed="${v.mode === o.id}">
          ${CHECK}
          <span class="opt__ico">${o.emoji}</span>
          <span class="opt__name">${esc(o.label)}</span>
          <span class="opt__hint">${HINT.calories[o.id] || ''}</span>
        </button>`).join('')}
    </div>
    ${goal ? `
      <div class="card cal">
        <div class="cal__row">
          <div class="counter__label">Цель в день<small>ккал на человека</small></div>
          <div class="counter__ctl">
            <button class="counter__btn" data-act="cal-target" data-delta="-100" aria-label="Меньше">${icon('minus')}</button>
            <span class="counter__val" id="cal-val" style="min-width:66px">${v.target}</span>
            <button class="counter__btn" data-act="cal-target" data-delta="100" aria-label="Больше">${icon('plus')}</button>
          </div>
        </div>
        <input class="range" id="cal-range" type="range" min="${CAL_MIN}" max="${CAL_MAX}" step="50" value="${v.target}" aria-label="Цель в день, ккал">
        <div class="budget__scale"><span>${nf0.format(CAL_MIN)}</span><span>${nf0.format(CAL_MAX)} ккал</span></div>
      </div>
      <p class="note" id="cal-note">${icon('info')}${calNote(v.target)}</p>` : ''}`;
}
function syncCalRange() {
  const r = document.getElementById('cal-range');
  if (r) r.style.setProperty('--fill', rangeFill(Number(r.value), CAL_MIN, CAL_MAX));
}

function rangeFill(v, min, max) {
  const pct = Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  return `calc(${pct.toFixed(2)}% + ${(15 - 0.3 * pct).toFixed(1)}px)`;
}
function bodyBudget(def, value) {
  const e = answer('eaters', { adults: 1, children: 0, servings: 1 });
  const meals = parseArr(answer('meals', ['breakfast', 'lunch'])).length;
  const parts = [`${e.adults} ${plural(e.adults, 'взрослый', 'взрослых', 'взрослых')}`];
  if (e.children) parts.push(`${e.children} ${plural(e.children, 'ребёнок', 'ребёнка', 'детей')}`);
  parts.push(`${meals} ${plural(meals, 'приём', 'приёма', 'приёмов')} в день`);
  parts.push(`${e.servings} ${plural(e.servings, 'порция', 'порции', 'порций')} на приём`);
  const v = Math.min(def.max, Math.max(def.min, value));
  return `
    <div class="budget">
      <p class="budget__sum">${parts.join(' · ')}</p>
      <div class="budget__row">
        ${BUDGET_EDIT
          ? `<input class="budget__input" id="budget-input" type="text" inputmode="numeric" autocomplete="off" value="${value}" aria-label="Бюджет на неделю, ₽">`
          : `<div class="budget__value" id="budget-value">${nf0.format(value)}<small>₽</small></div>`}
        <button class="budget__edit ${BUDGET_EDIT ? 'on' : ''}" data-act="budget-edit" aria-label="Ввести сумму вручную" aria-pressed="${BUDGET_EDIT}">${icon('swap')}</button>
      </div>
      <p class="budget__hint">${BUDGET_EDIT ? 'в неделю · введи любую сумму от 1 000 до 100 000 ₽' : 'в неделю · нажми ⇄, чтобы ввести любую сумму'}</p>
      <input class="range" id="budget-range" type="range" min="${def.min}" max="${def.max}" step="${def.step_v}" value="${v}" style="--fill:${rangeFill(v, def.min, def.max)}" aria-label="Бюджет на неделю">
      <div class="budget__scale"><span>${nf0.format(def.min)} ₽</span><span>${nf0.format(def.max)} ₽</span></div>
      <div id="budget-stats"></div>
    </div>`;
}

function updateBudgetStats() {
  const box = document.getElementById('budget-stats');
  if (!box) return;
  const budget = Number(STEP.value) || 5500;
  const pv = J(eng.preview(budget));
  const diff = budget - pv.total;
  let reserve;
  if (pv.over_budget) {
    reserve = `<div class="reserve reserve--warn">${icon('info')}<div><b>Бюджета не хватает</b><p>Даже самый экономный вариант выходит в ${rub(pv.total)} — на ${rub(pv.total - budget)} больше. Подними бюджет, сократи дни или приёмы пищи.</p></div></div>`;
  } else if (diff < 50) {
    reserve = `<div class="reserve">${icon('star')}<div><b>С запасом</b><p>${rub(budget)} — почти ровно столько, сколько нужно на эту неделю (~${rub(pv.total)}). Запас совсем небольшой: цены в магазине могут измениться.</p></div></div>`;
  } else {
    reserve = `<div class="reserve">${icon('star')}<div><b>С запасом</b><p>${rub(budget)} — это примерно на ${rub(diff)} больше, чем нужно на эту неделю (~${rub(pv.total)}). Хватит на продукты подороже.</p></div></div>`;
  }
  box.innerHTML = `${reserve}
    <div class="stats3">
      <div class="stat3"><b>${rub(pv.total)}</b><span>неделя выйдет</span></div>
      <div class="stat3"><b>${rub(pv.per_portion)}</b><span>на порцию</span></div>
      <div class="stat3"><b>${pv.portions}</b><span>порций в неделю</span></div>
    </div>
    <p class="note">${icon('info')}<span>Пока считаем по каталогу. После сборки уточним цены на сайте магазина и пересчитаем план.</span></p>`;
}

// ---------------------------------------------------------------- loading
function renderLoading() {
  app.innerHTML = `
    <section class="loading">
      <div class="loading__orbit">
        <div class="loading__chef">👨‍🍳</div>
        ${['🍅', '🥚', '🧀', '🍗', '🥦', '🍝'].map((e, i) => `<span style="--d:${(-(i / 6) * 5.2).toFixed(2)}s">${e}</span>`).join('')}
      </div>
      <div>
        <h1 class="h1">Собираем твою неделю</h1>
        <p class="sub">${esc(storeName())} · бюджет ${rub(Number(STEP.value) || 5500)}</p>
      </div>
      <div class="loading__stages" id="stages">
        ${STAGES.map((s) => `<div class="stage"><span class="stage__dot"></span><span>${s}</span></div>`).join('')}
      </div>
    </section>`;
}

async function startBuild() {
  SCREEN = 'loading';
  renderLoading();
  const stageEls = [...document.querySelectorAll('#stages .stage')];
  const mark = (i, cls) => stageEls[i] && stageEls[i].classList.add(cls);
  mark(0, 'now');
  // First pass: which products end up in the basket. Then ask the official
  // store site for their current prices, and build the final plan with them.
  const pre = J(eng.generate());
  const ids = pre.shopping.map((i) => i.product);
  const prices = refreshPrices(ids, { silent: true });
  for (let i = 0; i < STAGES.length; i++) {
    mark(i, 'now');
    await sleep(i === 0 ? 700 : 480);
    stageEls[i].classList.remove('now');
    mark(i, 'on');
    stageEls[i].querySelector('.stage__dot').textContent = '✓';
  }
  await prices;
  PLAN = J(eng.generate());
  CHECKED = {};
  SCREEN = 'app';
  TAB = 'plan';
  INTRO = !INTRO_SEEN;
  BUDGET_EDIT = false;
  persist();
  render();
}

// ------------------------------------------------------------------- app
function pricePill() {
  const name = storeName();
  if (PRICE.state === 'loading') {
    return `<button class="pill" data-act="refresh-prices">${icon('refresh', 'spin')}<span>Обновляем цены…${PRICE.progress ? ` ${PRICE.progress.done} из ${PRICE.progress.all}` : ''}</span></button>`;
  }
  if (PRICE.state === 'live') {
    return `<button class="pill pill--live" data-act="refresh-prices" title="Цены получены с официального сайта сети (${PRICE.live} из ${PRICE.total} позиций)">${icon('refresh')}<span>Цены с сайта «${esc(name)}» · ${PRICE.live} из ${PRICE.total}</span></button>`;
  }
  if (PRICE.state === 'model') {
    return `<button class="pill" data-act="refresh-prices" title="${esc(NO_LIVE[PRICE.reason] || NO_LIVE.unreachable)} — расчёт по каталогу">${icon('refresh')}<span>Цены по каталогу · ${esc(name)}</span></button>`;
  }
  return `<button class="pill" data-act="refresh-prices">${icon('refresh')}<span>Уточнить цены · ${esc(name)}</span></button>`;
}

function renderApp(animate = false) {
  app.innerHTML = `
    <div id="tab" class="tabview ${animate ? 'anim' : ''} ${INTRO && TAB === 'plan' ? 'tabview--intro' : ''}"></div>
    ${INTRO && TAB === 'plan' ? '<div class="fab"><button class="cta" data-act="intro">Отлично</button></div>' : ''}
    <nav class="tabbar" aria-label="Разделы">
      ${TABS.map(([id, label, ic]) => `
        <button data-act="tab" data-tab="${id}" class="${TAB === id ? 'on' : ''}" aria-current="${TAB === id ? 'page' : 'false'}">
          ${icon(ic)}<span>${label}</span>${id === 'swipe' && LIKED.size ? `<span class="cnt">${LIKED.size}</span>` : ''}
        </button>`).join('')}
    </nav>`;
  renderTab();
}

function renderTab() {
  const host = document.getElementById('tab');
  if (!host) return;
  if (TAB === 'plan') host.innerHTML = viewPlan();
  else if (TAB === 'swipe') { host.innerHTML = viewSwipe(); attachSwipe(); }
  else if (TAB === 'shop') host.innerHTML = viewShop();
  else if (TAB === 'prices') host.innerHTML = viewPrices();
  else host.innerHTML = viewProfile();
  hydrateImages();
}

// ---- plan ---------------------------------------------------------------
function viewPlan() {
  const p = PLAN;
  const pct = p.budget > 0 ? Math.min(100, Math.round((p.total / p.budget) * 100)) : 100;
  const over = p.over_budget;
  const cal = answer('calories', { mode: 'none', target: 2000 });
  const perDay = p.days ? Math.round(p.menu.reduce((s, e) => s + e.kcal, 0) / p.days) : 0;
  const best = p.compare[0];
  const me = p.compare.find((c) => c.store_id === p.store_id);
  const diff = me && best ? me.total - best.total : 0;
  return `
    <section class="result">
      <h1 class="ptitle">Твоя неделя готова!</h1>
      <div class="sumrow">
        <div class="sumcard">
          <div class="sumcard__k">Потрачено из ${rub(p.budget)}</div>
          <div class="sumcard__v">${rub(p.total)}</div>
          <div class="sumcard__bar ${over ? 'is-over' : ''}" role="progressbar" aria-label="Потрачено" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
          <span class="tagline ${over ? 'is-over' : ''}">${over ? `перерасход ${rub(p.total - p.budget)}` : `сэкономлено ${rub(Math.max(0, p.savings))}`}</span>
        </div>
        <button class="sumcard shopcard" data-act="tab" data-tab="shop">
          <span class="shopcard__ico">${icon('cart')}</span>
          <span>
            <span class="shopcard__t" style="display:block">Список покупок</span>
            <span class="shopcard__s">${p.positions} ${plural(p.positions, 'позиция', 'позиции', 'позиций')}${icon('next')}</span>
          </span>
        </button>
      </div>
      <div class="pills">
        ${pricePill()}
        <button class="pill" data-act="rebuild">${icon('refresh')}<span>Другой вариант</span></button>
        ${diff > 1 ? `<button class="pill" data-act="tab" data-tab="prices">${icon('tag')}<span>В «${esc(best.name)}» на ${rub(diff)} дешевле</span></button>` : ''}
      </div>
      ${over ? `<div class="warn">Бюджет ${rub(p.budget)} ниже минимально возможного (${rub(p.total)}). Увеличь бюджет или сократи дни — и мы пересоберём неделю.</div>` : ''}
      ${p.missing_meals && p.missing_meals.length ? `<div class="warn">Для приёмов «${p.missing_meals.map((m) => (MEAL[m] ? MEAL[m][0] : m)).join('», «')}» не нашлось подходящих блюд. ${REJECTED.size ? `Часть блюд отклонена в «Знакомстве» — <button data-act="clear-rejected">вернуть их</button>. ` : ''}Отметь ещё технику в профиле — и мы пересоберём неделю.</div>` : ''}
      ${cal && cal.mode === 'goal' ? `<p class="kcal">В среднем <b>≈${nf0.format(perDay)} ккал в день</b> на человека · цель ${nf0.format(cal.target)}</p>` : ''}
      <div class="seclabel">Меню · ${p.menu.length} ${plural(p.menu.length, 'блюдо', 'блюда', 'блюд')} · ${p.portions} ${plural(p.portions, 'порция', 'порции', 'порций')}</div>
      ${p.menu.length ? '' : `
      <div class="empty center">
        <div style="font-size:40px;margin-bottom:6px">🥗</div>
        <b>Не нашлось ни одного блюда</b>
        Сними часть ограничений — например, добавь технику или сними режим питания.
        <br><button class="ghost" data-act="edit-quiz">Изменить параметры</button>
      </div>`}
      <div class="dishes">
        ${p.menu.map((e) => `
          <div class="dish">
            <button class="dish__main" data-act="recipe" data-id="${e.recipe_id}">
              ${dishImg(e.recipe_id, e.image_key, e.emoji, 240, 240)}
              <span class="dish__txt">
                <span class="dish__meal">${DAY_SHORT[e.day] || ''} · ${MEAL[e.meal] ? MEAL[e.meal][0] : e.meal}</span>
                <span class="dish__name">${esc(e.name)}</span>
                <span class="dish__meta">${e.time} мин · ${e.kcal} ккал${e.batch ? ' · <em>впрок</em>' : ''}${e.liked ? ' · <em>❤</em>' : ''}</span>
              </span>
            </button>
            <button class="dish__swap" data-act="swap" data-day="${e.day}" data-meal="${e.meal}" data-id="${e.recipe_id}" aria-label="Заменить блюдо «${esc(e.name)}»"><span>${icon('swap')}</span><span>Заменить</span></button>
          </div>`).join('')}
      </div>
    </section>`;
}

// ---- recipe sheet ---------------------------------------------------------
let LAST_RECIPE = null;   // recipe sheet to return to after "Готовить по шагам"
function openRecipe(id) {
  const r = J(eng.recipe_detail(id));
  if (!r || !r.id) return;
  LAST_RECIPE = id;
  eng.track('recipe_open');
  const k = familyFactor() / Math.max(0.5, r.serves);
  const liked = LIKED.has(id);
  const meal = MEAL[r.category] || ['', ''];
  sheetRoot.innerHTML = `
    <div class="sheet-back" data-act="close-sheet">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(r.name)}">
        <div class="sheet__grab"><i></i></div>
        <button class="sheet__close" data-act="close-sheet" aria-label="Закрыть">${icon('close')}</button>
        <div class="sheet__img">${dishImg(r.id, r.image_key, r.emoji, 800, 600, 'ph--wide')}</div>
        <div class="sheet__body">
          <div>
            <div class="dish__meal">${meal[1]} ${meal[0]}</div>
            <h2 class="h1" style="margin-top:4px">${esc(r.name)}</h2>
            <p class="sub">Подготовка ${r.prep_min} мин + готовка ${r.cook_min} мин · на ${nf2.format(r.serves)} ${plural(Math.round(r.serves), 'порцию', 'порции', 'порций')}</p>
          </div>
          <div class="macros">
            <div class="macro"><b>${r.kcal}</b><span>ккал</span></div>
            <div class="macro"><b>${nf2.format(r.protein)}</b><span>белки, г</span></div>
            <div class="macro"><b>${nf2.format(r.fat)}</b><span>жиры, г</span></div>
            <div class="macro"><b>${nf2.format(r.carbs)}</b><span>углеводы, г</span></div>
          </div>
          <div>
            <h3 class="h2">Ингредиенты</h3>
            <div class="mt8">${r.ingredients.map((i) => `<div class="ing"><span>${esc(ingName(i.product))}</span><b>${qtyText(i.qty * k, i.unit)}</b></div>`).join('')}</div>
            <p class="small muted mt8">Количества — на твою семью (×${nf2.format(k)})</p>
          </div>
          <div>
            <h3 class="h2">Приготовление</h3>
            <ol class="steps mt12">${r.steps.map((s) => `<li><span></span><span>${esc(s)}</span></li>`).join('')}</ol>
          </div>
        </div>
        <div class="sheet__actions">
          <button class="cta cta--sm" data-act="cook" data-id="${id}">👨‍🍳 Готовить по шагам</button>
          <button class="ghost" data-act="save-dish" data-id="${id}">${liked ? '❤ Сохранено' : '🤍 Сохранить'}</button>
          <button class="ghost" data-act="plan-dish" data-id="${id}">📅 В план</button>
          <button class="ghost" data-act="share-dish" data-id="${id}">${icon('share')}Поделиться</button>
        </div>
      </div>
    </div>`;
  hydrateImages();
}
function ingName(pid) {
  if (!MATRIX) MATRIX = J(eng.price_matrix()) || [];
  const row = MATRIX.find((p) => p.id === pid);
  return row ? row.name : pid;
}

function openCook(id) {
  const r = J(eng.recipe_detail(id));
  if (!r || !r.id) return;
  COOK = { r, i: 0 };
  drawCook();
}
function drawCook() {
  const { r, i } = COOK;
  const last = i >= r.steps.length - 1;
  const el = document.createElement('div');
  el.className = 'cook';
  el.innerHTML = `
    <div class="cook__top">
      <button data-act="cook-close">✕ Выйти</button>
      <span>${esc(r.name)}</span>
      <span style="width:74px"></span>
    </div>
    <div class="cook__step">
      <div class="cook__num">Шаг ${i + 1} из ${r.steps.length}</div>
      <div class="cook__text">${esc(r.steps[i])}</div>
    </div>
    <div class="cook__bot">
      <button class="ghost" data-act="cook-prev" ${i === 0 ? 'disabled' : ''}>← Назад</button>
      <button class="cta" data-act="${last ? 'cook-close' : 'cook-next'}">${last ? '✓ Готово' : 'Дальше →'}</button>
    </div>`;
  sheetRoot.innerHTML = '';
  sheetRoot.appendChild(el);
}

function openIntro() {
  INTRO = false;
  INTRO_SEEN = true;
  persist();
  renderApp();
  sheetRoot.innerHTML = `
    <div class="sheet-back" data-act="close-sheet">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Что дальше">
        <div class="sheet__grab"><i></i></div>
        <button class="sheet__close" data-act="close-sheet" aria-label="Закрыть">${icon('close')}</button>
        <div class="sheet__body" style="padding-bottom:0">
          <div>
            <h2 class="h1">План готов</h2>
            <p class="sub">Он сохранён на этом устройстве. Что можно сделать дальше:</p>
          </div>
        </div>
        <div class="tips">
          <div class="tip"><span class="tip__ic">${icon('cart')}</span><div><b>Список покупок</b><p>Продукты с количествами и ценами — отмечай купленное.</p></div></div>
          <div class="tip"><span class="tip__ic">${icon('swap')}</span><div><b>Заменить блюдо</b><p>Не понравилось — нажми «Заменить» у блюда, и мы подберём другое в рамках бюджета.</p></div></div>
          <div class="tip"><span class="tip__ic">${icon('heart')}</span><div><b>Знакомство</b><p>Свайпай блюда: понравившиеся попадут в план в первую очередь.</p></div></div>
        </div>
        <div class="sheet__foot"><button class="cta" data-act="close-sheet">Понятно</button></div>
      </div>
    </div>`;
}

// ---- shopping list --------------------------------------------------------
function viewShop() {
  const p = PLAN;
  const groups = new Map();
  for (const it of p.shopping) {
    if (!groups.has(it.category)) groups.set(it.category, []);
    groups.get(it.category).push(it);
  }
  const done = p.shopping.filter((i) => CHECKED[i.product]).length;
  const pct = p.positions ? Math.round((done / p.positions) * 100) : 0;
  const pantry = parseArr(answer('pantry', []));
  return `
    <section class="shop">
      <h1 class="ptitle">Список покупок</h1>
      <p class="psub">${esc(storeName(p.store_id))} · ${p.positions} ${plural(p.positions, 'позиция', 'позиции', 'позиций')} на неделю</p>
      <div class="card shop__head mt16">
        <div class="shop__nums"><b>${rub(p.total)}</b><span>из ${rub(p.budget)} · куплено ${done} из ${p.positions}</span></div>
        <div class="progress mt12" role="progressbar" aria-label="Куплено" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        ${pantry.length ? `<p class="small muted mt12">Уже дома (не в списке): ${pantry.map((id) => esc(pantryName(id))).join(', ')}</p>` : ''}
      </div>
      ${[...groups.entries()].map(([cat, items]) => `
        <div class="cat">
          <div class="cat__h"><span>${esc(cat)}</span><span>${rub(items.reduce((s, i) => s + i.price, 0))}</span></div>
          ${items.map((it) => `
            <button class="item ${CHECKED[it.product] ? 'done' : ''}" data-act="check" data-id="${it.product}" aria-pressed="${!!CHECKED[it.product]}">
              <span class="item__check">${CHECKED[it.product] ? icon('check') : ''}</span>
              <span class="item__ico">${it.emoji}</span>
              <span class="grow">
                <span class="item__name">${esc(it.name)}${it.live ? `<span class="badge-live" title="${esc(liveTitle(it.product))}"></span>` : ''}</span>
                <span class="item__qty">${qtyText(it.qty, it.unit)} × ${rub(it.unit_price)}</span>
              </span>
              <span class="item__price">${rub(it.price)}${it.old_unit_price > it.unit_price ? `<s>${rub(it.old_unit_price * it.qty)}</s>` : ''}</span>
            </button>`).join('')}
        </div>`).join('')}
      <div class="shop__foot">
        <div class="row between">
          <span class="small muted">Итого</span>
          <span class="shop__total">${rub(p.total)}</span>
        </div>
        <div class="shop__actions">
          <button class="ghost" data-act="copy-list">${icon('copy')}Скопировать</button>
          <button class="ghost" data-act="share-list">${icon('share')}Поделиться</button>
          <button class="ghost" data-act="refresh-prices">${icon('refresh')}Цены</button>
        </div>
      </div>
    </section>`;
}
// what exactly was found on the store's site for a catalogue product
function liveTitle(id) {
  const nm = PRICE.names && PRICE.names[id];
  return nm ? `Цена с сайта сети: ${nm}` : 'Цена с сайта сети';
}
function pantryName(id) {
  const st = META.steps.find((s) => s.id === 'pantry');
  const o = st && st.options.find((x) => x.id === id);
  return o ? o.label : id;
}
function listText() {
  const p = PLAN;
  const groups = new Map();
  for (const it of p.shopping) {
    if (!groups.has(it.category)) groups.set(it.category, []);
    groups.get(it.category).push(it);
  }
  const lines = [`Лёгкость · список покупок (${storeName(p.store_id)})`];
  for (const [cat, items] of groups) {
    lines.push('', cat.toUpperCase());
    for (const it of items) lines.push(`${CHECKED[it.product] ? '☑' : '☐'} ${it.name} — ${qtyText(it.qty, it.unit)} — ${rub(it.price)}`);
  }
  lines.push('', `Итого: ${rub(p.total)} из ${rub(p.budget)}`);
  return lines.join('\n');
}
async function share(text, title) {
  try {
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch { /* cancelled */ }
  try { await navigator.clipboard.writeText(text); toast('Скопировано в буфер обмена'); }
  catch { toast('Не удалось скопировать'); }
}

// ---- swipe ----------------------------------------------------------------
function loadDeck() {
  DECK = J(eng.swipe_pool()) || [];
  DECK_LOADED = true;
}
function viewSwipe() {
  const liked = LIKED.size;
  const head = `
    <div class="swipe__head">
      <h1 class="ptitle" style="font-size:24px">${SWIPE_MODE === 'deck' ? 'Знакомство' : 'Сохранённые'}</h1>
      <div class="tabs">
        <button class="tab ${SWIPE_MODE === 'deck' ? 'on' : ''}" data-act="swipe-mode" data-mode="deck">Свайп</button>
        <button class="tab ${SWIPE_MODE === 'saved' ? 'on' : ''}" data-act="swipe-mode" data-mode="saved">Сохранённые${liked ? ` · ${liked}` : ''}</button>
      </div>
    </div>
    <p class="psub">${SWIPE_MODE === 'deck' ? 'Свайпай: понравившиеся блюда попадут в план в первую очередь.' : 'Блюда, которые ты сохранил.'}</p>
    ${REJECTED.size ? '<button class="ghost mt12" data-act="clear-rejected">↺ Вернуть отклонённые (' + REJECTED.size + ')</button>' : ''}`;
  if (SWIPE_MODE === 'saved') return `<section class="swipe">${head}${viewSaved()}</section>`;
  if (!DECK_LOADED) loadDeck();
  if (!DECK.length) {
    const none = !LIKED.size && !REJECTED.size;
    return `<section class="swipe">${head}
      <div class="empty center">
        <div style="font-size:40px;margin-bottom:6px">${none ? '🥗' : '🎉'}</div>
        <b>${none ? 'Под твои условия не подошло ни одно блюдо' : 'Ты посмотрел все блюда'}</b>
        ${none ? 'Сними часть ограничений — например, стиль готовки или режим питания. Технику, аллергии и нелюбимые продукты мы не ослабляем.' : 'Понравившиеся — в «Сохранённых».'}
        <br>${none
          ? '<button class="ghost" data-act="edit-quiz">Изменить параметры</button>'
          : `<button class="ghost" data-act="swipe-mode" data-mode="saved">Открыть сохранённые (${liked})</button>`}
      </div></section>`;
  }
  const top = DECK[0];
  const next = DECK[1];
  return `
    <section class="swipe">
      ${head}
      <div class="swipe__stage" id="stage">
        ${next ? cardHtml(next, 'scard--next') : ''}
        ${cardHtml(top, 'scard--top')}
      </div>
      <div class="swipe__ctl">
        <button class="swipe__btn swipe__btn--no" data-act="swipe-btn" data-dir="left" aria-label="Не нравится">✕</button>
        <button class="swipe__btn swipe__btn--info" data-act="recipe" data-id="${top.id}" aria-label="Подробнее">i</button>
        <button class="swipe__btn swipe__btn--yes" data-act="swipe-btn" data-dir="right" aria-label="Нравится">❤</button>
      </div>
      <p class="swipe__hint">Вправо — нравится, влево — нет. Осталось карточек: ${DECK.length}</p>
    </section>`;
}
function cardHtml(c, cls) {
  return `
    <article class="scard ${cls}" data-id="${c.id}">
      <div class="scard__img">${dishImg(c.id, c.image_key, c.emoji, 720, 540)}</div>
      <div class="scard__stamp scard__stamp--like">Нравится</div>
      <div class="scard__stamp scard__stamp--nope">Не моё</div>
      <div class="scard__body">
        <div class="scard__name">${esc(c.name)}</div>
        <div class="scard__meta">
          <span>${MEAL[c.category] ? MEAL[c.category][1] + ' ' + MEAL[c.category][0] : c.category}</span>
          <span>⏱ ${c.time} мин</span>
          <span>🔥 ${c.kcal} ккал</span>
        </div>
        <div class="scard__ing">${esc(c.ingredients.join(', '))}</div>
      </div>
    </article>`;
}
function attachSwipe() {
  hydrateImages();
  const card = document.querySelector('.scard--top');
  if (!card) return;
  const like = card.querySelector('.scard__stamp--like');
  const nope = card.querySelector('.scard__stamp--nope');
  let sx = 0; let sy = 0; let dx = 0; let dy = 0; let on = false;
  const paint = () => {
    card.style.transform = `translate(${dx}px, ${dy * 0.3}px) rotate(${dx / 14}deg)`;
    like.style.opacity = dx > 0 ? Math.min(1, dx / 90) : 0;
    nope.style.opacity = dx < 0 ? Math.min(1, -dx / 90) : 0;
  };
  card.addEventListener('pointerdown', (e) => {
    on = true; sx = e.clientX; sy = e.clientY; dx = 0; dy = 0;
    card.style.transition = 'none';
    try { card.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  card.addEventListener('pointermove', (e) => {
    if (!on) return;
    dx = e.clientX - sx; dy = e.clientY - sy;
    paint();
  });
  const finish = () => {
    if (!on) return;
    on = false;
    if (Math.abs(dx) > 90) commitSwipe(dx > 0 ? 'right' : 'left');
    else {
      card.style.transition = 'transform .25s ease';
      card.style.transform = '';
      like.style.opacity = 0; nope.style.opacity = 0;
    }
  };
  card.addEventListener('pointerup', finish);
  card.addEventListener('pointercancel', finish);
}
function commitSwipe(dir) {
  const card = document.querySelector('.scard--top');
  const item = DECK[0];
  if (!item) return;
  const right = dir === 'right';
  if (card) {
    card.style.transition = 'transform .28s ease, opacity .28s ease';
    card.style.transform = `translate(${right ? 420 : -420}px, 40px) rotate(${right ? 22 : -22}deg)`;
    card.style.opacity = '0';
  }
  eng.swipe(item.id, right);
  syncState();
  DECK.shift();
  // the week follows the swipes: liked dishes move to the front, rejected ones leave
  if (PLAN) PLAN = J(eng.generate());
  if (right) toast(`❤ ${item.name} — сохранено`);
  persist();
  setTimeout(() => renderApp(), 230);
}

function viewSaved() {
  const list = J(eng.saved()) || [];
  if (!list.length) {
    return '<div class="empty center"><div style="font-size:40px;margin-bottom:6px">🤍</div><b>Пока пусто</b>Свайпай блюда вправо — они появятся здесь и попадут в план в первую очередь.</div>';
  }
  return `<div class="saved">
    ${list.map((r) => `
      <div class="dish">
        <button class="dish__main" data-act="recipe" data-id="${r.id}">
          ${dishImg(r.id, r.image_key, r.emoji, 240, 240)}
          <span class="dish__txt">
            <span class="dish__meal">${MEAL[r.category] ? MEAL[r.category][1] + ' ' + MEAL[r.category][0] : r.category}</span>
            <span class="dish__name">${esc(r.name)}</span>
            <span class="dish__meta">${r.prep_min + r.cook_min} мин · ${r.kcal} ккал</span>
          </span>
        </button>
        <button class="dish__swap" data-act="unsave" data-id="${r.id}" aria-label="Убрать из сохранённых"><span>${icon('close')}</span><span>Убрать</span></button>
      </div>`).join('')}
  </div>`;
}

// ---- prices ---------------------------------------------------------------
function priceExplain() {
  return `
    <details class="explain" open>
      <summary>Как мы считаем цены${icon('back')}</summary>
      <ol>
        <li><b>Сначала спрашиваем официальный сайт сети</b>Для Магнита и ВкусВилла цены приходят с их сайтов в момент сборки плана. Ответ кэшируется на 20 минут, поэтому цены могут отставать на несколько минут.</li>
        <li><b>Цены по карте лояльности не выдаём за обычные</b>Если цена действует только по карте, мы не используем её как повседневную — считаем по обычной цене.</li>
        <li><b>Не нашли цену — считаем по каталогу</b>Базовая цена продукта × коэффициент сети (±4% разброс). Это оценка, а не цена с сайта; такие позиции отмечены без зелёной точки.</li>
        <li><b>Количества округляем до того, что можно купить</b>Целые упаковки и штуки, 10 г для веса, 0,1 кг и 0,1 л для объёма. Поэтому в корзине всегда чуть больше, чем нужно по рецепту.</li>
        <li><b>Бюджет — жёсткое ограничение</b>Сначала собираем разнообразную неделю, затем заменяем блюда на более дешёвые, пока корзина не уложится в бюджет.</li>
        <li><b>Порции считаем на всю семью</b>(взрослые + 0,6 × дети) × порций на приём. «Порции поменьше» уменьшают всё на четверть.</li>
      </ol>
    </details>`;
}
function viewPrices() {
  if (!MATRIX) MATRIX = J(eng.price_matrix()) || [];
  const sid = storeId();
  const q = norm(PRICE_QUERY);
  const rows = q ? MATRIX.filter((p) => norm(p.name).includes(q) || norm(p.category).includes(q)) : MATRIX;
  const p = PLAN;
  const max = p ? Math.max(...p.compare.map((c) => c.total)) : 1;
  const best = p ? p.compare[0] : null;
  const me = p ? p.compare.find((c) => c.store_id === sid) : null;
  return `
    <section class="prices">
      <h1 class="ptitle">Цены</h1>
      <p class="psub">Сравниваем корзину по 13 сетям и показываем, откуда взята цена каждого продукта.</p>
      ${p ? `
        <div class="card mt16">
          <div class="row between"><h2 class="h2">Твоя корзина в сетях</h2><span class="small muted">${p.positions} поз.</span></div>
          <div class="compare mt12">
            ${p.compare.map((c) => `
              <div class="compare__row ${c.store_id === sid ? 'me' : ''}">
                <span class="ellipsis">${esc(c.name)}</span>
                <span class="compare__bar"><i style="width:${Math.round((c.total / max) * 100)}%;background:${c.color}"></i></span>
                <span class="compare__val">${rub(c.total)}</span>
              </div>`).join('')}
          </div>
          <p class="small muted mt12">${me && best && me.store_id !== best.store_id ? `В «${esc(best.name)}» эта корзина на ${rub(me.total - best.total)} дешевле. ` : 'Выбранная сеть — самая выгодная для этой корзины. '}${PRICE.state === 'live' ? 'Цены выбранной сети — с официального сайта.' : 'Цены — по каталогу сервиса.'}</p>
        </div>` : ''}
      ${priceExplain()}
      <label class="search">
        ${icon('search')}
        <input id="price-search" value="${esc(PRICE_QUERY)}" placeholder="Найти продукт…" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="search">
      </label>
      ${rows.length ? rows.map((row) => {
        const mine = row.prices.find((x) => x.store_id === sid) || row.prices[0];
        const sorted = [...row.prices].sort((a, b) => a.price - b.price);
        const open = OPEN_PRODUCT === row.id;
        const lo = sorted[0].price; const hi = sorted[sorted.length - 1].price;
        return `
          <div class="prod">
            <button class="prod__main" data-act="open-prod" data-id="${row.id}" aria-expanded="${open}">
              <span class="prod__ico">${row.emoji}</span>
              <span class="grow">
                <span class="prod__name">${esc(row.name)}${mine.live ? '<span class="badge-live" title="Цена с сайта сети"></span>' : ''}</span>
                <span class="prod__sub">${esc(storeName(sid))} · ${esc(row.category)}</span>
              </span>
              <span class="prod__price">${rub(mine.price)}<s>за 1 ${esc(row.unit)}</s></span>
            </button>
            ${open ? `
              <div class="prod__list">
                ${sorted.map((s, i) => `
                  <div class="prod__store ${i === 0 ? 'best' : ''}">
                    <span class="ellipsis">${esc(s.name)}</span>
                    <span class="bar"><i style="width:${hi > lo ? 20 + Math.round(((s.price - lo) / (hi - lo)) * 80) : 100}%;background:${s.color}"></i></span>
                    <span>${rub(s.price)}</span>
                  </div>`).join('')}
                <button class="ghost mt8" data-act="price-one" data-id="${row.id}" style="width:100%">${icon('refresh')}Проверить цену на сайте «${esc(storeName(sid))}»</button>
              </div>` : ''}
          </div>`;
      }).join('') : '<div class="empty"><b>Ничего не нашли</b>Попробуй другое слово.</div>'}
    </section>`;
}

// ---- profile --------------------------------------------------------------
function viewProfile() {
  const e = answer('eaters', { adults: 1, children: 0, servings: 1 });
  const meals = parseArr(answer('meals', [])).map((m) => (MEAL[m] || [m])[0]).join(', ');
  const dietStep = META.steps.find((s) => s.id === 'diet');
  const diet = parseArr(answer('diet', [])).map((d) => (dietStep.options.find((o) => o.id === d) || {}).label || d).join(', ');
  const a = J(eng.analytics()) || {};
  const f = a.funnel || {};
  const maxf = Math.max(1, f.quiz_start || 0, f.quiz_complete || 0, f.plan_generated || 0);
  const bar = (label, v) => `
    <div class="funnel__row"><span>${label}</span><span class="funnel__bar"><i style="width:${Math.round(((v || 0) / maxf) * 100)}%"></i></span><b>${v || 0}</b></div>`;
  return `
    <section class="profile">
      <h1 class="ptitle">Профиль</h1>
      <p class="psub">Всё хранится только на этом устройстве.</p>
      <div class="card mt16">
        <h2 class="h2">Мои параметры</h2>
        <dl class="kv mt12">
          <dt>Магазин</dt><dd>${esc(storeName())}</dd>
          <dt>Семья</dt><dd>${e.adults} взр.${e.children ? `, ${e.children} дет.` : ''}${e.servings > 1 ? `, ×${e.servings} порц.` : ''}</dd>
          <dt>Приёмы пищи</dt><dd>${esc(meals || '—')}</dd>
          <dt>Дней</dt><dd>${parseArr(answer('days', [])).length}</dd>
          <dt>Питание</dt><dd>${esc(diet || '—')}</dd>
          <dt>Бюджет</dt><dd>${rub(Number(answer('budget', 5500)))}</dd>
          <dt>Сохранённых блюд</dt><dd>${LIKED.size}</dd>
        </dl>
        <div class="row mt16" style="gap:8px">
          <button class="ghost grow" data-act="edit-quiz">${icon('edit')}Изменить</button>
          <button class="ghost ghost--danger grow" data-act="restart">Начать заново</button>
        </div>
      </div>

      <div class="plus">
        <h2 class="h2">Лёгкость Плюс ${PLUS ? '· активен' : ''}</h2>
        <ul>
          <li>Сравнение смет по разным магазинам</li>
          <li>Планирование 5 ужинов на 2 готовки</li>
          <li>ИИ-меню с отдельными пожеланиями</li>
          <li>Без рекламы и офлайн-доступ</li>
        </ul>
        <button class="cta cta--sm" data-act="paywall">${PLUS ? 'Управление подпиской' : 'Подключить за 199 ₽/мес'}</button>
      </div>

      <div class="card mt16">
        <h2 class="h2">Аналитика</h2>
        <p class="small muted mt8">Воронка квиза и выбор магазинов (локально, без передачи данных).</p>
        <div class="funnel mt12">
          ${bar('Начали квиз', f.quiz_start)}
          ${bar('Завершили', f.quiz_complete)}
          ${bar('Собрали план', f.plan_generated)}
          ${bar('Открыли список', f.shoplist_open)}
          ${bar('Открыли рецепт', f.recipe_open)}
        </div>
        <dl class="kv mt16">
          <dt>Конверсия квиза</dt><dd>${Math.round((a.completion_rate || 0) * 100)}%</dd>
          <dt>Средний бюджет</dt><dd>${rub(a.avg_budget || 0)}</dd>
          <dt>Свайпов вправо / влево</dt><dd>${(a.swipes || {}).right || 0} / ${(a.swipes || {}).left || 0}</dd>
          <dt>Замен блюд</dt><dd>${a.replacements || 0}</dd>
        </dl>
      </div>
    </section>`;
}

function openPaywall() {
  eng.track('paywall_open');
  sheetRoot.innerHTML = `
    <div class="sheet-back" data-act="close-sheet">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Лёгкость Плюс">
        <div class="sheet__grab"><i></i></div>
        <button class="sheet__close" data-act="close-sheet" aria-label="Закрыть">${icon('close')}</button>
        <div class="paywall">
          <div>
            <h2 class="h1">Лёгкость Плюс</h2>
            <div class="paywall__price mt12">199 ₽ <small>в месяц · 7 дней бесплатно</small></div>
          </div>
          <ul>
            <li>Сравнение смет по всем 13 магазинам</li>
            <li>Планирование 5 ужинов на 2 готовки</li>
            <li>ИИ-меню с отдельными пожеланиями</li>
            <li>Отключение рекламы</li>
          </ul>
          <p class="small muted">Базовое меню и список покупок остаются бесплатными.</p>
          ${PLUS
            ? '<button class="cta" data-act="plus-off">Отключить Плюс</button>'
            : '<button class="cta" data-act="plus-on">Попробовать 7 дней бесплатно</button>'}
          <p class="small muted center">Демо-режим: оплата не взимается, подписка включается локально.</p>
        </div>
      </div>
    </div>`;
}

// ------------------------------------------------------------------ prices
// why a store has no live prices
const NO_LIVE = {
  no_live_source: 'Онлайн-цен для этой сети пока нет',
  not_found: 'Сайт сети ответил, но цен не нашли',
  unreachable: 'Сайт сети не ответил',
  rate_limited: 'Магазин принял не все запросы — повтори через минуту',
};
// the proxy answers a batch of products; a long list is split so that no request outgrows the time budget
const PRICE_BATCH = 12;

async function fetchPrices(sid, ids, fresh) {
  const qs = new URLSearchParams({ store: sid });
  if (ids && ids.length) qs.set('ids', ids.join(','));
  if (fresh) qs.set('fresh', '1'); // a manual refresh skips the CDN cache
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 17000);
  try {
    const res = await fetch(`/api/prices?${qs}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let PRICE_RUN = 0; // a newer refresh takes over from an older one that is still waiting for its batches

async function refreshPrices(ids, opts = {}) {
  const sid = storeId();
  const run = ++PRICE_RUN;
  PRICE = { ...PRICE, state: 'loading', store: sid, progress: null };
  if (!opts.silent && SCREEN === 'app') renderApp();
  const list = ids && ids.length ? [...new Set(ids)] : null;
  const batches = list
    ? Array.from({ length: Math.ceil(list.length / PRICE_BATCH) }, (_, i) => list.slice(i * PRICE_BATCH, (i + 1) * PRICE_BATCH))
    : [null];
  // checking one product (opts.merge) keeps the prices already loaded for the others
  const overrides = opts.merge ? { ...(PRICE.overrides || {}) } : {};
  const names = opts.merge ? { ...(PRICE.names || {}) } : {};
  let total = opts.merge ? Math.max(PRICE.total || 0, list ? list.length : 0) : list ? list.length : 0;
  let reason = '';
  let updated = '';
  let done = 0;
  let failed = false;
  const show = (state) => {
    eng.set_prices(JSON.stringify(overrides));
    const live = Object.keys(overrides).length;
    PRICE = {
      ...PRICE, state, store: sid, live, overrides: { ...overrides }, names: { ...names }, updated, total,
      reason: live ? '' : reason || 'unreachable',
      progress: state === 'loading' && batches.length > 1 ? { done, all: list.length } : null,
    };
  };
  for (const batch of batches) {
    let data;
    try {
      data = await fetchPrices(sid, batch, !opts.silent);
    } catch (e) {
      if (run !== PRICE_RUN) return;
      console.warn('prices:', e);
      failed = true;
      // a full refresh that failed at once must not leave the prices of another store in the plan;
      // when a later batch fails, the prices already loaded are kept
      if (!opts.merge && !done) { for (const k of Object.keys(overrides)) { delete overrides[k]; delete names[k]; } }
      break;
    }
    if (run !== PRICE_RUN) return;
    for (const it of data.items || []) {
      if (it.live && it.price > 0) { overrides[it.id] = { price: it.price, old: it.old || 0 }; names[it.id] = it.name; }
      else { delete overrides[it.id]; delete names[it.id]; }
    }
    if (!list) total = (data.items || []).length;
    if (data.reason) reason = data.reason;
    updated = data.updated || updated;
    done += batch ? batch.length : total;
    if (batches.length > 1) {
      show('loading');
      if (SCREEN === 'app') renderApp();
    }
  }
  show(Object.keys(overrides).length ? 'live' : 'model');
  if (failed && !PRICE.live) PRICE = { ...PRICE, reason: 'unreachable' };
  MATRIX = null;
  if (PLAN && !opts.keepPlan) {
    PLAN = J(eng.generate());
    persist();
  }
  if (SCREEN === 'app') renderApp();
  if (opts.toast !== false && !opts.silent) {
    toast(PRICE.state === 'live' ? `Цены с сайта «${storeName()}»: ${PRICE.live} из ${PRICE.total} поз.` : `${NO_LIVE[PRICE.reason] || NO_LIVE.unreachable} — цены по каталогу`);
  }
}

// ------------------------------------------------------------------ events
function setStepValue(value) {
  STEP = J(eng.set_value(STEP.index, value));
  return STEP;
}
function familyValue() {
  const v = J(STEP.value) || { adults: 1, children: 0, servings: 1 };
  return {
    adults: Math.min(8, Math.max(1, Math.round(Number(v.adults) || 1))),
    children: Math.min(6, Math.max(0, Math.round(Number(v.children) || 0))),
    servings: Math.min(6, Math.max(1, Math.round(Number(v.servings) || 1))),
  };
}

const ACTIONS = {
  start() {
    if (QUIZ_DONE && PLAN) { SCREEN = 'app'; render(); return; }
    eng.track('quiz_start');
    ANIMATE_STEP = true;
    SCREEN = 'quiz';
    render();
  },
  back() {
    STEP = J(eng.back());
    BUDGET_EDIT = false;
    ANIMATE_STEP = true;
    render();
    window.scrollTo({ top: 0 });
  },
  async next() {
    const val = J(STEP.value);
    if (!canAdvance(STEP.def, val)) {
      toast(STEP.def.kind === 'days' ? 'Выбери хотя бы один день' : 'Выбери хотя бы один вариант');
      const box = document.querySelector('.qbody .grid, .qbody .days');
      if (box) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
      return;
    }
    BUDGET_EDIT = false;
    const r = J(eng.next());
    if (r && r.done) { syncState(); return startBuild(); }
    STEP = r;
    ANIMATE_STEP = true;
    persist();
    render();
    window.scrollTo({ top: 0 });
  },
  'pick-store'(el) {
    setStepValue(JSON.stringify(el.dataset.id));
    render();
  },
  toggle(el) {
    const id = el.dataset.id;
    const arr = parseArr(J(STEP.value));
    const next = arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
    setStepValue(JSON.stringify(next));
    syncState();
    render();
  },
  family(el) {
    const p = FAMILY_PRESETS.find((x) => x.id === el.dataset.id);
    if (!p) return;
    setStepValue(JSON.stringify({ adults: p.adults, children: p.children, servings: p.servings }));
    syncState();
    render();
  },
  count(el) {
    const v = familyValue();
    v[el.dataset.key] += Number(el.dataset.delta);
    setStepValue(JSON.stringify(v));
    syncState();
    render();
  },
  'days-quick'(el) {
    const sets = { all: ALL_DAYS, weekdays: WEEKDAYS, weekend: WEEKEND };
    const ids = sets[el.dataset.id];
    if (!ids) return;
    setStepValue(JSON.stringify(ids));
    syncState();
    render();
  },
  'tech-all'() {
    const opts = STEP.def.options.map((o) => o.id);
    const all = opts.every((id) => parseArr(J(STEP.value)).includes(id));
    setStepValue(JSON.stringify(all ? ['stove'] : opts));
    syncState();
    render();
  },
  'cal-mode'(el) {
    const v = J(STEP.value) || { mode: 'none', target: 2000 };
    v.mode = el.dataset.id;
    setStepValue(JSON.stringify(v));
    render();
  },
  'cal-target'(el) {
    const v = J(STEP.value) || { mode: 'goal', target: 2000 };
    v.target = Math.min(CAL_MAX, Math.max(CAL_MIN, v.target + Number(el.dataset.delta)));
    setStepValue(JSON.stringify(v));
    render();
  },
  'pantry-tab'(el) { PANTRY_TAB = el.dataset.id; render(); },
  'search-clear'() {
    SEARCH[STEP.def.id] = '';
    render();
    const input = document.getElementById('step-search');
    if (input) input.focus();
  },
  'budget-edit'() {
    BUDGET_EDIT = !BUDGET_EDIT;
    render();
  },
  tab(el) {
    TAB = el.dataset.tab;
    if (TAB === 'shop') eng.track('shoplist_open');
    if (TAB === 'swipe') DECK_LOADED = false;
    persist();
    renderApp(true);
    window.scrollTo({ top: 0 });
  },
  intro() { openIntro(); },
  rebuild() {
    PLAN = J(eng.rebuild());
    persist();
    renderApp();
    toast('Собрали другой вариант недели');
  },
  swap(el) {
    const before = el.dataset.id;
    PLAN = J(eng.replace(Number(el.dataset.day), el.dataset.meal, before));
    persist();
    renderApp();
    const now = PLAN.menu.find((m) => m.day === Number(el.dataset.day) && m.meal === el.dataset.meal);
    if (now && now.recipe_id !== before) toast(`Теперь в плане: «${now.name}»`);
    else toast('Других подходящих блюд нет');
  },
  recipe(el) { openRecipe(el.dataset.id); },
  'close-sheet'(el, e) {
    if (el.classList.contains('sheet-back') && e.target !== el) return;
    sheetRoot.innerHTML = '';
    LAST_RECIPE = null;
  },
  'save-dish'(el) {
    const id = el.dataset.id;
    if (LIKED.has(id)) eng.unsave(id); else eng.swipe(id, true);
    syncState();
    DECK = DECK.filter((c) => c.id !== id);
    persist();
    openRecipe(id);
    toast(LIKED.has(id) ? 'Сохранено в «Сохранённые блюда»' : 'Убрали из сохранённых');
  },
  'plan-dish'(el) {
    const id = el.dataset.id;
    if (!LIKED.has(id)) eng.swipe(id, true);
    syncState();
    PLAN = J(eng.generate());
    persist();
    sheetRoot.innerHTML = '';
    LAST_RECIPE = null;
    TAB = 'plan';
    renderApp();
    toast('Блюдо добавлено в план');
  },
  cook(el) { openCook(el.dataset.id); },
  'cook-next'() { COOK.i = Math.min(COOK.r.steps.length - 1, COOK.i + 1); drawCook(); },
  'cook-prev'() { COOK.i = Math.max(0, COOK.i - 1); drawCook(); },
  'cook-close'() {
    COOK = null;
    sheetRoot.innerHTML = '';
    if (LAST_RECIPE) openRecipe(LAST_RECIPE);   // back to the recipe card
  },
  'share-dish'(el) {
    const r = J(eng.recipe_detail(el.dataset.id));
    if (!r) return;
    share(`${r.name} — ${r.kcal} ккал, ${r.prep_min + r.cook_min} мин\n\nИнгредиенты:\n${r.ingredients.map((i) => `• ${ingName(i.product)} — ${qtyText(i.qty * familyFactor() / Math.max(0.5, r.serves), i.unit)}`).join('\n')}\n\n${r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nЛёгкость`, r.name);
  },
  check(el) {
    const id = el.dataset.id;
    CHECKED[id] = !CHECKED[id];
    persist();
    renderTab();
  },
  'copy-list'() { share(listText(), 'Список покупок'); },
  'share-list'() { share(listText(), 'Список покупок'); },
  'refresh-prices'() { refreshPrices(PLAN ? PLAN.shopping.map((i) => i.product) : null); },
  'swipe-mode'(el) { SWIPE_MODE = el.dataset.mode; if (SWIPE_MODE === 'deck') DECK_LOADED = false; renderTab(); },
  'swipe-btn'(el) { commitSwipe(el.dataset.dir); },
  'clear-rejected'() {
    eng.clear_rejected();
    syncState();
    DECK_LOADED = false;
    if (PLAN) PLAN = J(eng.generate());
    persist();
    renderApp();
    toast('Отклонённые блюда возвращены');
  },
  unsave(el) {
    eng.unsave(el.dataset.id);
    syncState();
    DECK_LOADED = false;
    persist();
    renderApp();
    toast('Убрали из сохранённых');
  },
  'open-prod'(el) {
    OPEN_PRODUCT = OPEN_PRODUCT === el.dataset.id ? null : el.dataset.id;
    const input = document.getElementById('price-search');
    const pos = input ? input.selectionStart : null;
    renderTab();
    const again = document.getElementById('price-search');
    if (again && pos !== null) { again.focus(); again.setSelectionRange(pos, pos); }
  },
  'price-one'(el) {
    const id = el.dataset.id;
    const row = (MATRIX || []).find((p) => p.id === id);
    refreshPrices([id], { merge: true }).then(() => {
      const nm = PRICE.names && PRICE.names[id];
      const price = PRICE.overrides && PRICE.overrides[id];
      if (nm && price) toast(`${row ? row.name : ''}: ${nm} — ${rub(price.price)}`);
      else toast(`${NO_LIVE[PRICE.reason] || NO_LIVE.unreachable} — цена по каталогу`);
    });
  },
  'edit-quiz'() { SCREEN = 'quiz'; ANIMATE_STEP = true; render(); window.scrollTo({ top: 0 }); },
  restart() {
    localStorage.removeItem(LS_KEY);
    STEP = J(eng.reset());
    PLAN = null; CHECKED = {}; DECK = []; DECK_LOADED = false; MATRIX = null; SEARCH = {}; PANTRY_TAB = 'all';
    BUDGET_EDIT = false; INTRO = false; INTRO_SEEN = false; PRICE = { state: 'idle', live: 0, total: 0, store: null, updated: null };
    syncState();
    SCREEN = 'hero';
    render();
  },
  paywall() { openPaywall(); },
  'plus-on'() {
    eng.set_plus(true);
    syncState();
    persist();
    sheetRoot.innerHTML = '';
    renderApp();
    toast('Лёгкость Плюс активирован (демо)');
  },
  'plus-off'() {
    eng.set_plus(false);
    syncState();
    persist();
    sheetRoot.innerHTML = '';
    renderApp();
    toast('Плюс отключён');
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) fn(el, e);
});

let BUDGET_TIMER = 0;
let STATS_FRAME = 0;
function scheduleBudgetStats() {
  if (STATS_FRAME) return;
  STATS_FRAME = requestAnimationFrame(() => { STATS_FRAME = 0; updateBudgetStats(); });
}

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'budget-range') {
    const v = Number(t.value);
    const def = STEP.def;
    t.style.setProperty('--fill', rangeFill(v, def.min, def.max));
    setStepValue(String(v));
    const box = document.getElementById('budget-value');
    if (box) box.innerHTML = `${nf0.format(v)}<small>₽</small>`;
    const input = document.getElementById('budget-input');
    if (input) input.value = String(v);
    scheduleBudgetStats();
    return;
  }
  if (t.id === 'budget-input') {
    const n = Number(t.value.replace(/[^\d]/g, ''));
    if (n >= 1000 && n <= 100000) {
      clearTimeout(BUDGET_TIMER);
      BUDGET_TIMER = setTimeout(() => {
        setStepValue(String(n));
        updateBudgetStats();
        const r = document.getElementById('budget-range');
        if (r) {
          const c = Math.min(Number(r.max), Math.max(Number(r.min), n));
          r.value = String(c);
          r.style.setProperty('--fill', rangeFill(c, Number(r.min), Number(r.max)));
        }
      }, 250);
    }
    return;
  }
  if (t.id === 'cal-range') {
    const v = Number(t.value);
    const cur = J(STEP.value) || { mode: 'goal', target: 2000 };
    cur.target = v;
    setStepValue(JSON.stringify(cur));
    t.style.setProperty('--fill', rangeFill(v, CAL_MIN, CAL_MAX));
    const box = document.getElementById('cal-val');
    if (box) box.textContent = String(v);
    const note = document.getElementById('cal-note');
    if (note) note.innerHTML = `${icon('info')}${calNote(v)}`;
    return;
  }
  if (t.id === 'step-search') {
    const def = STEP.def;
    SEARCH[def.id] = t.value;
    const pos = t.selectionStart;
    render();
    const again = document.getElementById('step-search');
    if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    return;
  }
  if (t.id === 'price-search') {
    PRICE_QUERY = t.value;
    const pos = t.selectionStart;
    renderTab();
    const again = document.getElementById('price-search');
    if (again) { again.focus(); again.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (COOK) { ACTIONS['cook-close'](); return; }
    sheetRoot.innerHTML = '';
    LAST_RECIPE = null;
    return;
  }
  if (e.key === 'Enter' && e.target && e.target.id === 'budget-input') {
    BUDGET_EDIT = false;
    render();
  }
});

boot();
