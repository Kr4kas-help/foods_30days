import { authClient, getAccessToken } from './auth-client.js';
// Лёгкость — view layer. All domain logic (pricing, quiz state machine, menu
// generation, budget, swipe deck, search) lives in the Rust/WASM engine; this
// file only renders it and forwards user input.

const LS_KEY = 'legkost:v1';
const DAY_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const MEAL = {
  breakfast: ['Завтрак', '☕'],
  lunch: ['Обед', '🍲'],
  dinner: ['Ужин', '🌙'],
  snack: ['Перекус', '🍎'],
};
const BTN = { store: 'Выбрать магазин', allergies: 'Подтвердить и продолжить', budget: 'Собрать мой план' };
const DIET_LABEL = {
  no_restrictions: 'Без ограничений', vegetarian: 'Вегетарианское', vegan: 'Веганское',
  fish_no_meat: 'С рыбой, без мяса', keto: 'Кето', high_protein: 'Больше белка',
  small_portions: 'Порции поменьше', lean: 'Постное', mediterranean: 'Средиземноморское',
  home_cooking: 'Домашняя кухня',
};
const PANTRY_CAT = {
  eggs: 'meat', mince: 'meat', sausage: 'meat',
  milk: 'dairy', cheese: 'dairy', sourcream: 'dairy',
  potato: 'fresh', onion: 'fresh', tomato: 'fresh', carrot: 'fresh', greens: 'fresh',
  garlic: 'fresh', avocado: 'fresh', cucumber: 'fresh',
  bread: 'grocery', rice: 'grocery', pasta: 'grocery', buckwheat: 'grocery', oatmeal: 'grocery',
  tea: 'grocery', oil: 'grocery', sugar: 'grocery', flour: 'grocery',
};
const PANTRY_TABS = [['all', 'Все'], ['fresh', 'Свежее'], ['meat', 'Мясо и яйца'], ['dairy', 'Молочное'], ['grocery', 'Бакалея']];
const STAGES = [
  'Смотрим скидки недели…',
  'Подбираем рецепты…',
  'Считаем корзину…',
  'Сверяем с бюджетом…',
  'Собираем план…',
];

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
let PRICE = { state: 'idle', live: 0, total: 0, store: null, updated: null };
let DECK = [];
let DECK_LOADED = false;
let PRICE_QUERY = '';
let OPEN_PRODUCT = null;
let MATRIX = null;
let STORE_CATALOG = { store: null, status: 'idle', items: [], updatedAt: null, error: '' };
let STORE_CATALOG_RUN = 0;
let STORE_LIVE_PRICES = { store: null, status: 'idle', items: {}, updatedAt: null, live: 0, total: 0, reason: '', location: null, error: '' };
let COOK = null;
let AUTH_SESSION = null;
let AUTH_ERROR = '';
let AUTH_MODE = 'signin';
let ACCOUNT_DATA = null;
let ACCOUNT_SYNC_TIMER = null;
let ACCOUNT_SYNC_IN_FLIGHT = false;
let ACCOUNT_SYNC_PENDING = false;
let ACCOUNT_SYNC_STATUS = 'idle';
let ACCOUNT_SYNC_ERROR = '';

// ---------------------------------------------------------------- utilities
const J = (s) => { try { return JSON.parse(s); } catch { return null; } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const rub = (n) => `${nf0.format(Math.round(Number(n) || 0))} ₽`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
function dishImg(key, emoji, w = 640, h = 480) {
  const prompt = `${key}, simple home cooked dish, appetizing, top view, soft natural light, food photography, no text, no watermark`;
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&nologo=true&seed=${seedOf(key)}`;
  return `<img loading="lazy" decoding="async" alt="" src="${url}"><span class="fallback" aria-hidden="true">${emoji || '🍽️'}</span>`;
}
// AI images are progressive enhancement: if the generator is unreachable the
// <img> is removed and the emoji fallback underneath shows through.
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t && t.tagName === 'IMG') t.remove();
}, true);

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
function storeColor(id) { return (META.stores.find((s) => s.id === id) || {}).color || '#888'; }
function familyFactor() {
  const e = answer('eaters', { adults: 1, children: 0, servings: 1 });
  let f = (e.adults + 0.6 * e.children) * e.servings;
  if (parseArr(answer('diet', [])).includes('small_portions')) f *= 0.75;
  return f;
}

function syncState() {
  const st = J(eng.state()) || {};
  ANS = st.answers || {};
  const allowedStoreIds = new Set((META?.stores || []).map((store) => store.id));
  const selectedStore = answer('store', 'magnit');
  if (allowedStoreIds.size && !allowedStoreIds.has(selectedStore)) {
    const storeStepIndex = (META.steps || []).findIndex((step) => step.id === 'store');
    if (storeStepIndex >= 0) {
      eng.set_value(storeStepIndex, JSON.stringify('magnit'));
      const updated = J(eng.state()) || {};
      Object.assign(st, updated);
      ANS = st.answers || ANS;
    }
  }
  if (PLAN && typeof PLAN === 'object' && allowedStoreIds.size) {
    const nextPlan = { ...PLAN };
    if (!allowedStoreIds.has(nextPlan.store_id)) nextPlan.store_id = 'magnit';
    if (Array.isArray(nextPlan.compare)) {
      nextPlan.compare = nextPlan.compare.filter((store) => allowedStoreIds.has(store.store_id));
    }
    PLAN = nextPlan;
  }
  LIKED = new Set(st.liked || []);
  REJECTED = new Set(st.rejected || []);
  PLUS = !!st.plus;
  QUIZ_DONE = !!st.quiz_done;
  return st;
}
function setAccountSyncStatus(status, error = '') {
  ACCOUNT_SYNC_STATUS = status;
  ACCOUNT_SYNC_ERROR = status === 'error'
    ? String(error || 'Неизвестная ошибка').slice(0, 220)
    : '';

  const message = status === 'syncing'
    ? 'Синхронизируем данные с облаком…'
    : status === 'synced'
      ? 'Данные аккаунта сохранены в облаке.'
      : status === 'error'
        ? `Ошибка синхронизации: ${ACCOUNT_SYNC_ERROR}`
        : 'Проверяем облачное сохранение…';

  const statusNode = document.getElementById('account-sync-status');
  if (statusNode) {
    statusNode.textContent = message;
    statusNode.style.color = status === 'error' ? '#b42318' : '';
  }
  const retryNode = document.getElementById('account-sync-retry');
  if (retryNode) retryNode.hidden = status !== 'error';
}

function persist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      engine: J(eng.state()), checked: CHECKED, plan: PLAN, tab: TAB, screen: SCREEN === 'loading' ? 'app' : SCREEN,
    }));
  } catch { /* private mode */ }
  queueAccountSync();
}

async function refreshAuthSession() {
  if (!authClient) return null;
  const { data, error } = await authClient.getSession();
  if (error) throw error;
  AUTH_SESSION = data || null;
  if (AUTH_SESSION?.user) {
    try {
      await loadAccountData();
    } catch (syncError) {
      setAccountSyncStatus('error', syncError?.message || 'Не удалось загрузить данные аккаунта');
      console.warn('account data:', syncError);
    }
  } else {
    setAccountSyncStatus('idle');
  }
  return AUTH_SESSION;
}

function applyCloudAppState(cloudState) {
  if (!cloudState || typeof cloudState !== 'object' || !eng) return false;
  try {
    if (cloudState.engine) STEP = J(eng.restore(JSON.stringify(cloudState.engine)));
    CHECKED = cloudState.checked && typeof cloudState.checked === 'object' ? cloudState.checked : {};
    PLAN = cloudState.plan || null;
    TAB = ['plan', 'swipe', 'shop', 'prices', 'profile'].includes(cloudState.tab) ? cloudState.tab : 'plan';
    SCREEN = cloudState.screen === 'app' && PLAN ? 'app' : (cloudState.screen === 'quiz' ? 'quiz' : 'hero');
    syncState();
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        engine: J(eng.state()), checked: CHECKED, plan: PLAN, tab: TAB, screen: SCREEN,
      }));
    } catch { /* private mode */ }
    return true;
  } catch (error) {
    console.warn('cloud state restore:', error);
    return false;
  }
}

async function loadAccountData() {
  setAccountSyncStatus('syncing');
  const token = await getAccessToken();
  if (!token) throw new Error('Neon Auth не выдал токен для облачной синхронизации.');

  const response = await fetch('/api/account', { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || (response.status === 401
      ? 'Сессия истекла'
      : 'Не удалось загрузить данные аккаунта'));
  }

  ACCOUNT_DATA = payload;
  const restored = applyCloudAppState(ACCOUNT_DATA.app_state);
  // A returning user without a cloud snapshot keeps the current local state
  // and seeds it to the account, so the first device switch is lossless.
  if (!restored) {
    await syncAccountToServer();
  } else {
    setAccountSyncStatus('synced');
  }
  return ACCOUNT_DATA;
}

function queueAccountSync() {
  if (!AUTH_SESSION?.user || !authClient) return;
  clearTimeout(ACCOUNT_SYNC_TIMER);
  ACCOUNT_SYNC_TIMER = setTimeout(() => {
    syncAccountToServer().catch((error) => {
      setAccountSyncStatus('error', error?.message || 'Не удалось сохранить данные');
      console.warn('account sync:', error);
    });
  }, 1200);
}

async function syncAccountToServer() {
  if (!AUTH_SESSION?.user || !authClient) return;
  // Serialize writes. If the user changes something while a request is in
  // flight, send one more snapshot after it completes instead of allowing an
  // older request to overwrite a newer one.
  if (ACCOUNT_SYNC_IN_FLIGHT) {
    ACCOUNT_SYNC_PENDING = true;
    return;
  }

  ACCOUNT_SYNC_IN_FLIGHT = true;
  setAccountSyncStatus('syncing');
  try {
    do {
      ACCOUNT_SYNC_PENDING = false;
      const token = await getAccessToken();
      if (!token) throw new Error('Neon Auth не выдал токен для облачной синхронизации.');

      const eaters = answer('eaters', { adults: 1, children: 0 });
      const days = parseArr(answer('days', []));
      const body = {
        app_state: {
          engine: J(eng.state()),
          checked: CHECKED,
          plan: PLAN,
          tab: TAB,
          screen: SCREEN === 'loading' ? 'app' : SCREEN,
        },
        pantry_items: parseArr(answer('pantry', [])).map((id) => ({
          legacy_id: id,
          product_name: pantryName(id),
        })),
        weekly_plan: PLAN ? {
          title: 'План питания',
          days_count: Number(PLAN.days) || 7,
          budget_amount: Number(PLAN.budget) || 0,
          store_chain_id: PLAN.store_id || storeId(),
          menu: parseArr(PLAN.menu).map((item) => ({
            day_number: Number(item.day) + 1,
            meal_slot: item.meal,
            recipe_legacy_id: item.recipe_id,
            name_snapshot: item.name,
            is_batch: !!item.batch,
            is_liked: !!item.liked,
          })),
          shopping: parseArr(PLAN.shopping).map((item, index) => ({
            product_legacy_id: item.product,
            product_name_snapshot: item.name,
            quantity: Number(item.qty),
            unit: item.unit,
            unit_price: Number(item.unit_price),
            line_total: Number(item.price),
            is_live: !!item.live,
            is_checked: !!CHECKED[item.product],
            sort_order: index,
          })),
        } : null,
        profile: { display_name: AUTH_SESSION.user.name || null },
        preferences: {
          household_adults: Number(eaters.adults) || 1,
          household_children: Number(eaters.children) || 0,
          meal_types: parseArr(answer('meals', ['breakfast', 'lunch', 'dinner'])),
          diet_tags: parseArr(answer('diet', [])),
          allergens: parseArr(answer('allergies', [])),
          disliked_ingredients: parseArr(answer('dislikes', [])),
          cooking_methods: parseArr(answer('technique', [])),
          calorie_target: answer('calories', { mode: 'none' }).mode === 'goal' ? Number(answer('calories', {}).target) || null : null,
          weekly_budget: Number(answer('budget', 0)) || null,
          selected_store_chain_id: storeId(),
          plan_days: days.length || 7,
        },
      };
      const response = await fetch('/api/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Не удалось сохранить параметры аккаунта');
      }
    } while (ACCOUNT_SYNC_PENDING);
    setAccountSyncStatus('synced');
  } catch (error) {
    setAccountSyncStatus('error', error?.message || 'Не удалось сохранить данные');
    throw error;
  } finally {
    ACCOUNT_SYNC_IN_FLIGHT = false;
  }
}

function openAuth(mode = 'signin') {
  AUTH_MODE = mode;
  AUTH_ERROR = '';
  renderAuthSheet();
}

function renderAuthSheet() {
  sheetRoot.innerHTML = `
    <div class="sheet-back" data-act="auth-close">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Аккаунт">
        <div class="sheet__grab"><i></i></div>
        <button class="sheet__close" data-act="auth-close" aria-label="Закрыть">✕</button>
        <div class="paywall">
          <h2 class="h1">${AUTH_MODE === 'signup' ? 'Создать аккаунт' : 'Войти в аккаунт'}</h2>
          <p class="sub">Сохраняй настройки и возвращайся к своему плану с любого устройства.</p>
          ${AUTH_MODE === 'signup' ? '<label class="field-label">Имя<input id="auth-name" class="field" autocomplete="name" maxlength="80" placeholder="Как к тебе обращаться"></label>' : ''}
          <label class="field-label">Электронная почта<input id="auth-email" class="field" type="email" autocomplete="email" required placeholder="you@example.com"></label>
          <label class="field-label">Пароль<input id="auth-password" class="field" type="password" autocomplete="${AUTH_MODE === 'signup' ? 'new-password' : 'current-password'}" minlength="8" required placeholder="Не менее 8 символов"></label>
          ${AUTH_ERROR ? `<p class="small" style="color:#b42318">${esc(AUTH_ERROR)}</p>` : ''}
          <button class="btn" data-act="auth-submit">${AUTH_MODE === 'signup' ? 'Зарегистрироваться' : 'Войти'}</button>
          <button class="btn btn--ghost" data-act="auth-mode" data-mode="${AUTH_MODE === 'signup' ? 'signin' : 'signup'}">${AUTH_MODE === 'signup' ? 'Уже есть аккаунт? Войти' : 'Создать новый аккаунт'}</button>
        </div>
      </div>
    </div>`;
}

async function submitAuth() {
  if (!authClient) {
    AUTH_ERROR = 'Авторизация пока не настроена для этого окружения.';
    renderAuthSheet();
    return;
  }
  const email = document.getElementById('auth-email')?.value?.trim();
  const password = document.getElementById('auth-password')?.value || '';
  const name = document.getElementById('auth-name')?.value?.trim() || '';
  if (!email || password.length < 8) {
    AUTH_ERROR = 'Укажи корректную почту и пароль не короче 8 символов.';
    renderAuthSheet();
    return;
  }
  try {
    const result = AUTH_MODE === 'signup'
      ? await authClient.signUp.email({ email, password, name })
      : await authClient.signIn.email({ email, password });
    if (result.error) throw result.error;
    await refreshAuthSession();
    sheetRoot.innerHTML = '';
    renderApp();
    toast(AUTH_MODE === 'signup' ? 'Аккаунт создан' : 'Вход выполнен');
  } catch (error) {
    AUTH_ERROR = error?.message || 'Не удалось выполнить вход. Проверь почту и пароль.';
    renderAuthSheet();
  }
}

async function signOut() {
  if (!authClient) return;
  try {
    await authClient.signOut();
    AUTH_SESSION = null;
    ACCOUNT_DATA = null;
    ACCOUNT_SYNC_STATUS = 'idle';
    ACCOUNT_SYNC_ERROR = '';
    sheetRoot.innerHTML = '';
    renderApp();
    toast('Ты вышел из аккаунта');
  } catch (error) {
    toast(error?.message || 'Не удалось выйти');
  }
}

async function retryAccountSync() {
  if (!AUTH_SESSION?.user) return;
  try {
    await loadAccountData();
    if (ACCOUNT_SYNC_STATUS === 'synced') toast('Синхронизация завершена');
  } catch (error) {
    setAccountSyncStatus('error', error?.message || 'Не удалось синхронизировать данные');
    toast('Не удалось синхронизировать данные');
  }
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
  } else {
    STEP = J(eng.step());
  }
  syncState();
  try { await refreshAuthSession(); } catch (e) { console.warn('auth session:', e); }
  if (SCREEN === 'app' && (!QUIZ_DONE || !PLAN)) SCREEN = 'hero';
  render();
  if (SCREEN === 'app') refreshPrices(PLAN.shopping.map((i) => i.product), { silent: true });
}

function render() {
  app.classList.toggle('no-tabs', SCREEN !== 'app');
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
      <div class="hero__logo">🥗 Лёгкость</div>
      <div class="hero__art">
        <img alt="" src="/hero.jpg" onerror="this.remove()">
        <span class="fallback" aria-hidden="true">🥘</span>
      </div>
      <h1 class="h1">Неделя еды под твой бюджет — за 2 минуты</h1>
      <ul class="hero__bullets">
        <li><span class="ico">🏷️</span><span>Считаем по актуальным ценам твоего магазина — Магнит, Пятёрочка, Чижик и ещё 10 сетей</span></li>
        <li><span class="ico">🧾</span><span>Меню на 7 дней и список покупок с точными количествами</span></li>
        <li><span class="ico">💸</span><span>Бюджет — жёсткое ограничение: лишнего не предложим</span></li>
        <li><span class="ico">🔥</span><span>После квиза — «знакомство» с блюдами: свайпай, что нравится, и оно сохранится</span></li>
      </ul>
      <div class="stack">
        <button class="btn" data-act="start">${done ? 'Открыть мой план' : hasProgress ? 'Продолжить' : 'Начать'}</button>
        ${hasProgress ? '<button class="btn btn--ghost" data-act="restart">Начать заново</button>' : ''}
      </div>
      <p class="hero__note">Без регистрации · 12 вопросов · бесплатно</p>
    </section>`;
}

// ------------------------------------------------------------------- quiz
function renderQuiz() {
  const s = STEP;
  const def = s.def;
  const pct = Math.round(((s.index + 1) / s.total) * 100);
  app.innerHTML = `
    <div class="quiz">
      <div class="quiz__top">
        <div class="row between">
          <button class="quiz__back" data-act="back" ${s.index === 0 ? 'hidden' : ''} aria-label="Назад">←</button>
          <div class="quiz__count">Шаг ${s.index + 1} из ${s.total}</div>
          <div style="width:40px"></div>
        </div>
        <div class="quiz__bar" role="progressbar" aria-valuenow="${s.index + 1}" aria-valuemin="1" aria-valuemax="${s.total}"><i style="width:${pct}%"></i></div>
      </div>
      <div class="quiz__body ${ANIMATE_STEP ? 'anim' : ''}">
        <h1 class="h1">${esc(def.title)}</h1>
        <p class="sub">${esc(def.subtitle)}</p>
        ${stepBody(def)}
      </div>
      <div class="quiz__foot">
        <button class="btn" data-act="next">${BTN[def.id] || 'Дальше'}</button>
        ${def.id === 'dislikes' ? '<button class="quiz__skip" data-act="next">Пропустить</button>' : ''}
      </div>
    </div>`;
  ANIMATE_STEP = false;
  if (def.kind === 'budget') updateBudgetStats();
}

function stepBody(def) {
  const raw = STEP.value;
  const val = J(raw);
  switch (def.kind) {
    case 'store': return bodyStore(def, typeof val === 'string' ? val : 'magnit');
    case 'counters': return bodyCounters(val || { adults: 1, children: 0, servings: 1 });
    case 'days': return bodyDays(def, parseArr(val));
    case 'technique': return bodyChecks(def, parseArr(val), 'opt--tile');
    case 'calories': return bodyCalories(def, val || { mode: 'none', target: 2000 });
    case 'budget': return bodyBudget(def, Number(val) || Number(def.default));
    default: return bodyChecks(def, parseArr(val));
  }
}

function bodyStore(def, cur) {
  return `
    <div class="store-list" role="group" aria-label="Выбор торговой сети">
      ${def.options.map((o) => `
        <button class="opt store ${o.id === cur ? 'on' : ''}" data-act="pick-store" data-id="${o.id}" aria-pressed="${o.id === cur}">
          <span class="store-logo store-logo--${o.id}"><img src="/logos/${o.id}.svg" alt="" aria-hidden="true"></span>
          <span class="name">${esc(o.label)}</span>
        </button>`).join('')}
    </div>
    <div class="row between mt16">
      <span class="small muted">Страна</span>
      <select class="tab on" aria-label="Страна">
        <option selected>Россия</option>
        <option disabled>Казахстан — скоро</option>
        <option disabled>Беларусь — скоро</option>
      </select>
    </div>
    <p class="small muted mt8">Цены и скидки берём с официального сайта выбранной сети.</p>`;
}

function bodyCounters(v) {
  const row = (key, label, hint, min, max) => `
    <div class="counter">
      <div class="counter__label">${label}<small>${hint}</small></div>
      <div class="counter__ctl">
        <button class="counter__btn" data-act="count" data-key="${key}" data-delta="-1" ${v[key] <= min ? 'disabled' : ''} aria-label="Уменьшить">−</button>
        <span class="counter__val">${v[key]}</span>
        <button class="counter__btn" data-act="count" data-key="${key}" data-delta="1" ${v[key] >= max ? 'disabled' : ''} aria-label="Увеличить">+</button>
      </div>
    </div>`;
  return `<div class="stack mt16">
      ${row('adults', 'Взрослые', 'полные порции', 1, 8)}
      ${row('children', 'Дети', 'детские порции', 0, 6)}
      ${row('servings', 'Порций на приём', 'обычно 1', 1, 6)}
    </div>`;
}

function bodyDays(def, sel) {
  return `
    <div class="days">
      ${def.options.map((o) => `<button class="day ${sel.includes(o.id) ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${sel.includes(o.id)}">${esc(o.label)}</button>`).join('')}
    </div>
    <div class="dayhint">${sel.length ? `Планируем ${sel.length} ${plural(sel.length, 'день', 'дня', 'дней')} на этой неделе` : 'Выбери хотя бы один день'}</div>`;
}

function plural(n, one, few, many) {
  const m10 = n % 10; const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

function bodyChecks(def, sel) {
  const q = (SEARCH[def.id] || '').trim().toLowerCase();
  let opts = def.options;
  let head = '';
  if (def.id === 'dislikes') {
    head = `<div class="searchbox"><span>🔎</span><input id="step-search" data-step="${def.id}" value="${esc(SEARCH[def.id] || '')}" placeholder="Найти продукт…" autocomplete="off"></div>`;
    if (q) opts = opts.filter((o) => o.label.toLowerCase().includes(q));
  }
  if (def.id === 'pantry') {
    head = `
      <div class="tabs">
        ${PANTRY_TABS.map(([id, label]) => `<button class="tab ${PANTRY_TAB === id ? 'on' : ''}" data-act="pantry-tab" data-id="${id}">${label}</button>`).join('')}
      </div>`;
    if (PANTRY_TAB !== 'all') opts = opts.filter((o) => PANTRY_CAT[o.id] === PANTRY_TAB);
  }
  const tile = def.kind === 'technique' || def.id === 'pantry' || def.id === 'diet' ? 'opt--tile' : '';
  const tail = def.id === 'pantry'
    ? `<div class="picked">${sel.length ? `Выбрано: ${sel.length}` : 'Отметь, что уже есть — вычтем из покупок'}</div>`
    : def.id === 'allergies'
      ? '<div class="picked">Можно выбрать несколько</div>'
      : '';
  return `${head}
    <div class="grid grid--2" id="opts">
      ${opts.map((o) => `
        <button class="opt ${tile} ${sel.includes(o.id) ? 'on' : ''}" data-act="toggle" data-id="${esc(o.id)}" aria-pressed="${sel.includes(o.id)}">
          <span class="ico">${o.emoji}</span><span>${esc(o.label)}</span>
        </button>`).join('')}
    </div>${tail}`;
}

function bodyCalories(def, v) {
  const goal = v.mode === 'goal';
  return `
    <div class="stack mt16">
      ${def.options.map((o) => `
        <button class="opt ${v.mode === o.id ? 'on' : ''}" data-act="cal-mode" data-id="${o.id}" aria-pressed="${v.mode === o.id}">
          <span class="ico">${o.emoji}</span><span>${esc(o.label)}</span>
        </button>`).join('')}
    </div>
    ${goal ? `
      <div class="counter mt12">
        <div class="counter__label">Цель в день<small>ккал на человека</small></div>
        <div class="counter__ctl">
          <button class="counter__btn" data-act="cal-target" data-delta="-100" aria-label="Меньше">−</button>
          <span class="counter__val" style="min-width:64px">${v.target}</span>
          <button class="counter__btn" data-act="cal-target" data-delta="100" aria-label="Больше">+</button>
        </div>
      </div>
      <p class="small muted mt8">Подберём блюда так, чтобы приём пищи не выходил за ${Math.round(v.target / Math.max(1, parseArr(answer('meals', ['breakfast', 'lunch'])).length))} ккал.</p>` : ''}`;
}

function bodyBudget(def, value) {
  const pct = ((value - def.min) / (def.max - def.min)) * 100;
  return `
    <div class="budget__value">${nf0.format(value)}<small>₽</small></div>
    <input class="budget__range" id="budget-range" type="range" min="${def.min}" max="${def.max}" step="${def.step_v}" value="${value}" style="--pct:${pct}%" aria-label="Бюджет на неделю">
    <div class="budget__scale"><span>${nf0.format(def.min)} ₽</span><span>${nf0.format(def.max)} ₽</span></div>
    <div class="stats" id="budget-stats"></div>`;
}

function updateBudgetStats() {
  const box = document.getElementById('budget-stats');
  if (!box) return;
  const pv = J(eng.preview(Number(STEP.value) || 5500));
  const reserve = Math.ceil((pv.total * 1.1) / 50) * 50;
  box.innerHTML = `
    <div class="stat ${pv.over_budget ? 'stat--warn' : 'stat--ok'}"><div class="stat__k">Выйдет по плану</div><div class="stat__v">${rub(pv.total)}</div></div>
    <div class="stat"><div class="stat__k">С запасом 10%</div><div class="stat__v">${rub(reserve)}</div></div>
    <div class="stat"><div class="stat__k">Цена за порцию</div><div class="stat__v">${rub(pv.per_portion)}</div></div>
    <div class="stat"><div class="stat__k">Порций в неделю</div><div class="stat__v">${pv.portions}</div></div>
    ${pv.over_budget ? `<div class="warn" style="grid-column:1/-1">Даже самый экономный вариант выходит в ${rub(pv.total)}. Подними бюджет, сократи дни или приёмы пищи.</div>` : ''}`;
}

// ---------------------------------------------------------------- loading
function renderLoading() {
  app.innerHTML = `
    <section class="loading">
      <div>
        <div class="loading__orbit">
          <div class="loading__chef">👨‍🍳</div>
          ${['🍅', '🥚', '🧀', '🍗', '🥦', '🍝'].map((e, i) => `<span style="--a:${i * 60}deg">${e}</span>`).join('')}
        </div>
        <h1 class="h1 mt16">Собираем твою неделю</h1>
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
  persist();
  render();
}

// ------------------------------------------------------------------- app
function priceChip() {
  const name = storeName();
  if (PRICE.state === 'loading') return `<button class="pricechip" data-act="refresh-prices">⏳ Обновляем цены…${PRICE.progress ? ` ${PRICE.progress.done} из ${PRICE.progress.all}` : ''}</button>`;
  if (PRICE.state === 'live') return `<button class="pricechip live" data-act="refresh-prices" title="Цены получены с официального сайта сети (${PRICE.live} из ${PRICE.total} позиций)"><span class="badge-live"></span>Цены онлайн · ${esc(name)} · ${PRICE.live}/${PRICE.total}</button>`;
  if (PRICE.state === 'model') return `<button class="pricechip model" data-act="refresh-prices" title="${esc(NO_LIVE[PRICE.reason] || NO_LIVE.unreachable)} — расчёт по каталогу">Цены: каталог · ${esc(name)} ↻</button>`;
  return `<button class="pricechip model" data-act="refresh-prices">Цены · ${esc(name)} ↻</button>`;
}

function renderApp() {
  const liked = LIKED.size;
  app.innerHTML = `
    <header class="topbar">
      <button class="topbar__logo" data-act="tab" data-tab="plan">🥗 Лёгкость</button>
      ${priceChip()}
    </header>
    <div id="tab"></div>
    <nav class="tabbar" aria-label="Разделы">
      <button data-act="tab" data-tab="plan" class="${TAB === 'plan' ? 'on' : ''}"><span class="ic">📅</span>План</button>
      <button data-act="tab" data-tab="swipe" class="${TAB === 'swipe' ? 'on' : ''}"><span class="ic">🔥</span>Знакомство${liked ? `<span class="cnt">${liked}</span>` : ''}</button>
      <button data-act="tab" data-tab="shop" class="${TAB === 'shop' ? 'on' : ''}"><span class="ic">🛒</span>Покупки</button>
      <button data-act="tab" data-tab="prices" class="${TAB === 'prices' ? 'on' : ''}"><span class="ic">🏷️</span>Цены</button>
      <button data-act="tab" data-tab="profile" class="${TAB === 'profile' ? 'on' : ''}"><span class="ic">👤</span>Профиль</button>
    </nav>`;
  renderTab();
}

function renderTab() {
  const host = document.getElementById('tab');
  if (!host) return;
  if (TAB === 'plan') host.innerHTML = viewPlan();
  else if (TAB === 'swipe') { host.innerHTML = viewSwipe(); attachSwipe(); }
  else if (TAB === 'shop') host.innerHTML = viewShop();
  else if (TAB === 'prices') {
    loadStoreCatalog(storeId());
    host.innerHTML = viewPrices();
  }
  else host.innerHTML = viewProfile();
}

// ---- plan ---------------------------------------------------------------
function viewPlan() {
  const p = PLAN;
  const byDay = new Map();
  for (const e of p.menu) {
    if (!byDay.has(e.day)) byDay.set(e.day, []);
    byDay.get(e.day).push(e);
  }
  const best = p.compare[0];
  const me = p.compare.find((c) => c.store_id === p.store_id);
  const diff = me && best ? me.total - best.total : 0;
  return `
    <section class="result">
      <div class="result__hero">
        <h1 class="result__title">Твоя неделя готова!</h1>
        <div class="result__sum">${rub(p.total)}</div>
        <div class="result__of">из ${rub(p.budget)} · ${esc(storeName(p.store_id))}</div>
        <div class="result__chips">
          <span class="chip">💰 Экономия ${rub(Math.max(0, p.savings))}</span>
          <span class="chip">🧾 ${p.positions} ${plural(p.positions, 'позиция', 'позиции', 'позиций')}</span>
          <span class="chip">🍽️ ${p.portions} ${plural(p.portions, 'порция', 'порции', 'порций')}</span>
          ${p.liked_used ? `<span class="chip">❤ ${p.liked_used} из сохранённых</span>` : ''}
        </div>
      </div>
      ${p.over_budget ? `<div class="warn">Бюджет ${rub(p.budget)} ниже минимально возможного (${rub(p.total)}). Увеличь бюджет или сократи дни — и мы пересоберём неделю.</div>` : ''}
      ${p.missing_meals && p.missing_meals.length ? `<div class="warn">Для приёмов «${p.missing_meals.map((m) => (MEAL[m] ? MEAL[m][0] : m)).join('», «')}» не нашлось подходящих блюд. ${REJECTED.size ? `Часть блюд отклонена в «Знакомстве» — <button data-act="clear-rejected" style="text-decoration:underline;font-weight:800">вернуть их</button>. ` : ''}Отметь ещё технику в профиле — и мы пересоберём неделю.</div>` : ''}
      <div class="result__actions">
        <button class="btn" data-act="tab" data-tab="shop">🛒 Список покупок</button>
        <button class="btn btn--ghost" data-act="rebuild">🔄 Другой вариант</button>
      </div>
      ${diff > 1 ? `
        <button class="card row between" data-act="tab" data-tab="prices" style="text-align:left">
          <span class="grow"><b>В «${esc(best.name)}» эта корзина на ${rub(diff)} дешевле</b><br><span class="small muted">Сравнение по 6 сетям →</span></span>
          <span>🏷️</span>
        </button>` : ''}
      ${[...byDay.entries()].map(([day, entries]) => {
        const kcal = entries.reduce((s, e) => s + e.kcal, 0);
        return `
        <div class="dayblock">
          <div class="dayblock__h"><b>${DAY_FULL[day]}</b><span>${kcal} ккал · ${entries.length} ${plural(entries.length, 'приём', 'приёма', 'приёмов')}</span></div>
          ${entries.map((e) => `
            <div class="dish">
              <button class="dish__img" data-act="recipe" data-id="${e.recipe_id}" aria-label="Открыть рецепт">${dishImg(e.image_key || e.recipe_id, e.emoji, 240, 240)}</button>
              <button class="grow" data-act="recipe" data-id="${e.recipe_id}" style="text-align:left">
                <div class="dish__meal">${MEAL[e.meal] ? MEAL[e.meal][1] + ' ' + MEAL[e.meal][0] : e.meal}</div>
                <div class="dish__name">${esc(e.name)}</div>
                <div class="dish__meta"><span>⏱ ${e.time} мин</span><span>🔥 ${e.kcal} ккал</span>${e.batch ? '<span class="tag">🥡 впрок</span>' : ''}${e.liked ? '<span class="tag tag--like">❤</span>' : ''}</div>
              </button>
              <button class="dish__swap" data-act="swap" data-day="${e.day}" data-meal="${e.meal}" data-id="${e.recipe_id}" aria-label="Заменить блюдо" title="Заменить">↻</button>
            </div>`).join('')}
        </div>`;
      }).join('')}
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
        <button class="sheet__close" data-act="close-sheet" aria-label="Закрыть">✕</button>
        <div class="sheet__img">${dishImg(r.image_key || r.id, r.emoji, 800, 600)}</div>
        <div class="sheet__body">
          <div>
            <div class="dish__meal">${meal[1]} ${meal[0]}</div>
            <h2 class="h1" style="font-size:24px">${esc(r.name)}</h2>
            <p class="sub">⏱ подготовка ${r.prep_min} мин + готовка ${r.cook_min} мин · на ${nf2.format(r.serves)} ${plural(Math.round(r.serves), 'порцию', 'порции', 'порций')}</p>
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
            <ol class="steps mt8">${r.steps.map((s) => `<li><span></span><span>${esc(s)}</span></li>`).join('')}</ol>
          </div>
        </div>
        <div class="sheet__actions">
          <button class="btn ${liked ? 'btn--soft' : 'btn--ghost'}" data-act="save-dish" data-id="${id}">${liked ? '❤ Сохранено' : '🤍 Сохранить'}</button>
          <button class="btn btn--ghost" data-act="plan-dish" data-id="${id}">📅 В план</button>
          <button class="btn btn--ghost" data-act="cook" data-id="${id}">👨‍🍳 Готовить по шагам</button>
          <button class="btn btn--ghost" data-act="share-dish" data-id="${id}">↗ Поделиться</button>
        </div>
      </div>
    </div>`;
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
      <button data-act="cook-close" style="color:#fff;font-size:15px;font-weight:700">✕ Выйти</button>
      <span class="small" style="opacity:.7">${esc(r.name)}</span>
      <span style="width:56px"></span>
    </div>
    <div class="cook__step">
      <div class="cook__num">Шаг ${i + 1} из ${r.steps.length}</div>
      <div class="cook__text">${esc(r.steps[i])}</div>
    </div>
    <div class="cook__bot">
      <button class="btn" data-act="cook-prev" ${i === 0 ? 'disabled' : ''}>← Назад</button>
      <button class="btn main" data-act="${last ? 'cook-close' : 'cook-next'}">${last ? '✓ Готово' : 'Дальше →'}</button>
    </div>`;
  sheetRoot.innerHTML = '';
  sheetRoot.appendChild(el);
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
      <div class="card">
        <div class="row between"><h1 class="h2">Список покупок</h1><span class="chip chip--green">${done} из ${p.positions}</span></div>
        <div class="progress mt12"><i style="width:${pct}%"></i></div>
        <div class="row between mt12">
          <span class="small muted">${esc(storeName(p.store_id))} · ${p.positions} ${plural(p.positions, 'позиция', 'позиции', 'позиций')}</span>
          <span class="small"><b>${rub(p.total)}</b> из ${rub(p.budget)}</span>
        </div>
        ${pantry.length ? `<div class="small muted mt12">Уже дома (не в списке): ${pantry.map((id) => esc(pantryName(id))).join(', ')}</div>` : ''}
      </div>
      ${[...groups.entries()].map(([cat, items]) => `
        <div class="cat">
          <div class="cat__h"><span>${esc(cat)}</span><span>${rub(items.reduce((s, i) => s + i.price, 0))}</span></div>
          ${items.map((it) => `
            <button class="item ${CHECKED[it.product] ? 'done' : ''}" data-act="check" data-id="${it.product}" aria-pressed="${!!CHECKED[it.product]}">
              <span class="item__check">${CHECKED[it.product] ? '✓' : ''}</span>
              <span class="item__ico">${it.emoji}</span>
              <span class="grow">
                <span class="item__name">${esc(it.name)} ${it.live ? `<span class="badge-live" title="${esc(liveTitle(it.product))}"></span>` : ''}</span>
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
        <div class="row" style="gap:8px">
          <button class="btn btn--soft btn--sm grow" data-act="copy-list">📋 Скопировать</button>
          <button class="btn btn--soft btn--sm grow" data-act="share-list">↗ Поделиться</button>
          <button class="btn btn--soft btn--sm grow" data-act="refresh-prices">↻ Цены</button>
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
    <div class="row between">
      <h1 class="h1" style="font-size:22px">${SWIPE_MODE === 'deck' ? 'Знакомство с блюдами' : 'Сохранённые блюда'}</h1>
      <div class="row" style="gap:6px">
        <button class="tab ${SWIPE_MODE === 'deck' ? 'on' : ''}" data-act="swipe-mode" data-mode="deck">Свайп</button>
        <button class="tab ${SWIPE_MODE === 'saved' ? 'on' : ''}" data-act="swipe-mode" data-mode="saved">Сохранённые${liked ? ` · ${liked}` : ''}</button>
      </div>
    </div>
    ${REJECTED.size ? `<button class="btn btn--ghost btn--sm" data-act="clear-rejected" style="justify-self:start">↺ Вернуть отклонённые (${REJECTED.size})</button>` : ''}`;
  if (SWIPE_MODE === 'saved') return `<section class="swipe">${head}${viewSaved()}</section>`;
  if (!DECK_LOADED) loadDeck();
  if (!DECK.length) {
    return `<section class="swipe">${head}
      <div class="empty">
        <div class="empty__ico">🎉</div>
        <h2 class="h2">Ты посмотрел все блюда</h2>
        <p class="sub">Понравившиеся — в «Сохранённых». Они получают приоритет при сборке плана.</p>
        <button class="btn btn--soft btn--sm" data-act="swipe-mode" data-mode="saved">Открыть сохранённые (${liked})</button>
        ${REJECTED.size ? '<button class="btn btn--ghost btn--sm" data-act="clear-rejected">↺ Вернуть отклонённые и посмотреть заново</button>' : ''}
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
      <div class="scard__img">${dishImg(c.image_key || c.id, c.emoji, 720, 900)}</div>
      <div class="scard__stamp scard__stamp--like">Нравится</div>
      <div class="scard__stamp scard__stamp--nope">Не моё</div>
      <div class="scard__body">
        <div class="scard__name">${esc(c.name)}</div>
        <div class="scard__meta">
          <span class="chip">${MEAL[c.category] ? MEAL[c.category][1] + ' ' + MEAL[c.category][0] : c.category}</span>
          <span class="chip">⏱ ${c.time} мин</span>
          <span class="chip">🔥 ${c.kcal} ккал</span>
        </div>
        <div class="scard__ing">${esc(c.ingredients.join(', '))}</div>
      </div>
    </article>`;
}
function attachSwipe() {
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
    return `<div class="empty"><div class="empty__ico">🤍</div><h2 class="h2">Пока пусто</h2><p class="sub">Свайпай блюда вправо — они появятся здесь и попадут в план в первую очередь.</p></div>`;
  }
  return `<div class="saved" style="padding:0">
    ${list.map((r) => `
      <div class="dish">
        <button class="dish__img" data-act="recipe" data-id="${r.id}">${dishImg(r.image_key || r.id, r.emoji, 240, 240)}</button>
        <button class="grow" data-act="recipe" data-id="${r.id}" style="text-align:left">
          <div class="dish__meal">${MEAL[r.category] ? MEAL[r.category][1] + ' ' + MEAL[r.category][0] : r.category}</div>
          <div class="dish__name">${esc(r.name)}</div>
          <div class="dish__meta"><span>⏱ ${r.prep_min + r.cook_min} мин</span><span>🔥 ${r.kcal} ккал</span></div>
        </button>
        <button class="dish__swap" data-act="unsave" data-id="${r.id}" aria-label="Убрать из сохранённых" title="Убрать">✕</button>
      </div>`).join('')}
  </div>`;
}

// ---- prices ---------------------------------------------------------------
async function loadStoreCatalog(sid, force = false) {
  if (!force && STORE_CATALOG.store === sid && ['loading', 'loaded', 'error'].includes(STORE_CATALOG.status)) return;
  const run = ++STORE_CATALOG_RUN;
  STORE_CATALOG = { store: sid, status: 'loading', items: [], updatedAt: null, error: '' };
  STORE_LIVE_PRICES = { store: sid, status: 'loading', items: {}, updatedAt: null, live: 0, total: 0, reason: '', location: null, error: '' };
  if (SCREEN === 'app' && TAB === 'prices') renderTab();

  try {
    const response = await fetch('/api/catalog?store=' + encodeURIComponent(sid) + '&limit=100', {
      headers: { Accept: 'application/json' },
      cache: force ? 'no-store' : 'default',
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (run !== STORE_CATALOG_RUN) return;
    STORE_CATALOG = {
      store: sid,
      status: 'loaded',
      items: Array.isArray(data.items) ? data.items : [],
      updatedAt: data.updated_at || null,
      error: '',
    };

    const priceIds = new Set(
      STORE_CATALOG.items
        .filter((item) => Number(item.store_product_count) > 0 || parseArr(item.alternatives).length > 0)
        .map((item) => item.legacy_id)
        .filter(Boolean)
    );
    if (PLAN && Array.isArray(PLAN.shopping)) {
      for (const item of PLAN.shopping) if (item && item.product) priceIds.add(item.product);
    }
    const ids = [...priceIds].slice(0, 40);
    if (!ids.length) {
      STORE_LIVE_PRICES = { store: sid, status: 'loaded', items: {}, updatedAt: null, live: 0, total: 0, reason: 'no_catalog_items', location: null, error: '' };
    } else {
      const qs = new URLSearchParams({ store: sid, ids: ids.join(',') });
      if (force) qs.set('fresh', '1');
      try {
        const priceResponse = await fetch('/api/prices?' + qs.toString(), { headers: { Accept: 'application/json' }, cache: force ? 'no-store' : 'default' });
        if (!priceResponse.ok) throw new Error('HTTP ' + priceResponse.status);
        const priceData = await priceResponse.json();
        if (run !== STORE_CATALOG_RUN) return;
        const byId = {};
        for (const item of parseArr(priceData.items)) byId[item.id] = item;
        STORE_LIVE_PRICES = {
          store: sid,
          status: 'loaded',
          items: byId,
          updatedAt: priceData.updated || null,
          live: Number(priceData.live) || 0,
          total: Number(priceData.total) || ids.length,
          reason: priceData.reason || '',
          location: priceData.location || null,
          error: '',
        };
      } catch (error) {
        if (run !== STORE_CATALOG_RUN) return;
        console.warn('catalog prices:', error);
        STORE_LIVE_PRICES = { store: sid, status: 'error', items: {}, updatedAt: null, live: 0, total: ids.length, reason: 'unreachable', location: null, error: error.message || 'Ошибка получения цен' };
      }
    }
  } catch (error) {
    if (run !== STORE_CATALOG_RUN) return;
    console.warn('catalog:', error);
    STORE_CATALOG = { store: sid, status: 'error', items: [], updatedAt: null, error: error.message || 'Ошибка загрузки' };
    STORE_LIVE_PRICES = { store: sid, status: 'error', items: {}, updatedAt: null, live: 0, total: 0, reason: 'unreachable', location: null, error: error.message || 'Ошибка загрузки' };
  }

  if (SCREEN === 'app' && TAB === 'prices' && storeId() === sid) renderTab();
}

function catalogStoreProducts(row) {
  return parseArr(row && row.store_products);
}

function catalogAlternatives(row) {
  return parseArr(row && row.alternatives);
}

function catalogPriceOffer(row) {
  return STORE_LIVE_PRICES.items && STORE_LIVE_PRICES.items[row.legacy_id] && STORE_LIVE_PRICES.items[row.legacy_id].live
    ? STORE_LIVE_PRICES.items[row.legacy_id]
    : null;
}

function catalogPackageLabel(item) {
  const quantity = Number(item.package_quantity) || 0;
  const unit = item.package_unit === 'ml' ? 'мл'
    : item.package_unit === 'g' ? 'г'
      : item.package_unit === 'pcs' ? 'шт.'
        : item.package_unit;
  return quantity ? nf2.format(quantity) + ' ' + unit : 'Фасовка не указана';
}

function catalogTokens(value) {
  const ignore = new Set(['и', 'для', 'из', 'на', 'в', 'со', 'без', 'шт', 'кг', 'г', 'мл', 'л', 'питьевое', 'пастеризованное', 'охлажденное', 'куриное', 'цельное']);
  return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ')
    .split(/\s+/).filter((token) => token.length > 1 && !ignore.has(token));
}

function catalogLivePackLabel(offer) {
  const pack = offer && offer.pack_size;
  if (!pack) return '';
  if (Number(pack.ml) > 0) return nf2.format(Number(pack.ml) >= 1000 ? Number(pack.ml) / 1000 : Number(pack.ml)) + (Number(pack.ml) >= 1000 ? ' л' : ' мл');
  if (Number(pack.g) > 0) return nf2.format(Number(pack.g) >= 1000 ? Number(pack.g) / 1000 : Number(pack.g)) + (Number(pack.g) >= 1000 ? ' кг' : ' г');
  if (Number(pack.pcs) > 0) return nf2.format(Number(pack.pcs)) + ' шт.';
  return '';
}

function catalogOfferMatchesSku(sku, offer) {
  if (!sku || !offer || !offer.name) return false;
  const a = new Set(catalogTokens(sku.display_name));
  const b = new Set(catalogTokens(offer.name));
  if (!a.size || !b.size) return false;
  const genericBrands = new Set(['разные производители', 'без бренда', 'собственная марка']);
  const brand = String(sku.brand || '').trim().toLowerCase();
  if (brand && !genericBrands.has(brand)) {
    const brandTokens = catalogTokens(brand);
    if (brandTokens.some((token) => !b.has(token))) return false;
  }
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  if (shared < 2 || shared / Math.min(a.size, b.size) < 0.6) return false;
  const expected = Number(sku.package_quantity) || 0;
  const actual = offer.pack_size || null;
  if (expected > 0 && actual) {
    const unit = sku.package_unit;
    const actualQuantity = unit === 'ml' ? Number(actual.ml) : unit === 'g' ? Number(actual.g) : unit === 'pcs' ? Number(actual.pcs) : 0;
    if (actualQuantity > 0 && Math.abs(actualQuantity - expected) / expected > 0.05) return false;
  } else if (brand === 'разные производители') {
    return false;
  }
  return true;
}

function catalogIsOutOfStock(item) {
  const status = (item && item.availability) || (item && item.attributes && item.attributes.catalog_availability) || '';
  return status === 'out_of_stock' || status === 'unavailable';
}

function catalogImageMarkup(imageUrl, emoji, label, className = 'catalog-product__image') {
  if (imageUrl) return '<img class="' + className + '" loading="lazy" decoding="async" src="' + esc(imageUrl) + '" alt="' + esc(label || '') + '">';
  return '<span class="catalog-product__placeholder" aria-hidden="true">' + esc(emoji || '🛒') + '</span>';
}

function catalogStoreLogoMarkup(id) {
  return '<span class="catalog-store-pill"><img src="/logos/' + esc(id) + '.svg" alt="" aria-hidden="true">' + esc(storeName(id)) + '</span>';
}

function catalogPriceUpdatedLabel(value = STORE_LIVE_PRICES.updatedAt) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function catalogUnitLabel(unit) {
  return unit === 'кг' ? 'кг' : unit === 'л' ? 'л' : unit === 'уп' ? 'уп.' : unit;
}

function catalogSearchUrl(storeIdValue, query) {
  const encoded = encodeURIComponent(query || '');
  const map = {
    magnit: 'https://magnit.ru/search/?query=',
    pyaterochka: 'https://5ka.ru/catalog/?q=',
    perekrestok: 'https://www.perekrestok.ru/search/?text=',
    lenta: 'https://lenta.com/search/?text=',
    auchan: 'https://www.auchan.ru/search/?text=',
    chizhik: 'https://chizhik.club/search/?q=',
  };
  return (map[storeIdValue] || 'https://magnit.ru/search/?query=') + encoded;
}

function catalogSkuMarkup(row, sku, liveOffer) {
  const matchedOffer = catalogOfferMatchesSku(sku, liveOffer) ? liveOffer : null;
  const observedPrice = Number(sku.price) > 0 ? Number(sku.price) : null;
  const livePackPrice = matchedOffer && Number(matchedOffer.pack) > 0 ? Number(matchedOffer.pack) : null;
  const actualPrice = observedPrice || livePackPrice;
  const unitLine = matchedOffer && Number(matchedOffer.price) > 0
    ? rub(matchedOffer.price) + ' / ' + catalogUnitLabel(matchedOffer.unit)
    : '';
  const available = !catalogIsOutOfStock(sku);
  const sourceLine = observedPrice
    ? (sku.source_type === 'official_import' ? 'Последняя цена с официальной карточки магазина' : 'Цена из сохранённого наблюдения магазина')
    : livePackPrice
      ? 'Цена с официального онлайн-каталога'
      : 'Актуальная цена для этой упаковки не получена';
  const image = catalogImageMarkup(sku.image_url || row.image_url, row.emoji, sku.display_name);
  const link = sku.product_url
    ? '<a href="' + esc(sku.product_url) + '" target="_blank" rel="noopener noreferrer">Карточка магазина ↗</a>'
    : '';
  const availability = !available ? '<span class="catalog-availability is-out">Нет в наличии в выбранном филиале</span>' : '';
  return '<article class="catalog-product catalog-product--primary">'
    + image
    + '<div class="catalog-product__body">'
    + '<div class="catalog-product__topline">' + catalogStoreLogoMarkup(sku.store_chain_id) + (matchedOffer ? '<span class="catalog-source-badge">Цена онлайн</span>' : '') + '</div>'
    + '<b>' + esc(sku.display_name) + '</b>'
    + '<span class="catalog-product__meta">' + esc(sku.brand || 'Бренд не указан') + ' · ' + esc(catalogPackageLabel(sku)) + '</span>'
    + availability
    + '<div class="catalog-price-line">' + (actualPrice ? '<strong>' + rub(actualPrice) + '</strong>' : '<strong class="catalog-price-missing">Цена уточняется</strong>') + (unitLine ? '<span>' + esc(unitLine) + '</span>' : '') + '</div>'
    + '<span class="catalog-product__meta">' + sourceLine + (matchedOffer ? ' · ' + catalogPriceUpdatedLabel() : observedPrice && sku.observed_at ? ' · проверено ' + esc(catalogPriceUpdatedLabel(sku.observed_at)) : '') + '</span>'
    + (observedPrice && sku.valid_until && new Date(sku.valid_until).getTime() < Date.now() ? '<span class="catalog-availability is-out">Цена устарела — проверь перед покупкой</span>' : '')
    + link
    + '</div></article>';
}

function catalogLiveOfferMarkup(row, offer, sid) {
  const price = Number(offer.pack) > 0 ? Number(offer.pack) : Number(offer.price);
  const packLabel = catalogLivePackLabel(offer);
  const unitLine = Number(offer.price) > 0 ? rub(offer.price) + ' / ' + catalogUnitLabel(offer.unit) : '';
  const link = '<a href="' + esc(catalogSearchUrl(sid, offer.name || row.name)) + '" target="_blank" rel="noopener noreferrer">Проверить товар в магазине ↗</a>';
  return '<article class="catalog-product catalog-product--live">'
    + catalogImageMarkup(row.image_url, row.emoji, offer.name || row.name)
    + '<div class="catalog-product__body">'
    + '<div class="catalog-product__topline">' + catalogStoreLogoMarkup(sid) + '<span class="catalog-source-badge">Другой вариант в этой сети</span></div>'
    + '<b>' + esc(offer.name || row.name) + '</b>'
    + (packLabel ? '<span class="catalog-product__meta">Фактическая фасовка: ' + esc(packLabel) + '</span>' : '')
    + '<span class="catalog-price-line"><strong>' + (price > 0 ? rub(price) : 'Цена не получена') + '</strong>' + (unitLine ? '<span>' + esc(unitLine) + '</span>' : '') + '</span>'
    + '<span class="catalog-product__meta">Предложение с официального сайта · ' + catalogPriceUpdatedLabel() + '</span>'
    + link
    + '</div></article>';
}

function catalogAlternativeMarkup(item) {
  const price = Number(item.price) > 0 ? Number(item.price) : null;
  const image = catalogImageMarkup(item.image_url, '🛒', item.display_name, 'catalog-product__image');
  const link = item.product_url ? '<a href="' + esc(item.product_url) + '" target="_blank" rel="noopener noreferrer">Открыть товар ↗</a>' : '';
  const priceText = price ? rub(price) : 'Цена в этой сети пока не получена';
  const availability = catalogIsOutOfStock(item) ? ' · нет в наличии' : '';
  return '<article class="catalog-product catalog-product--alternative">'
    + image
    + '<div class="catalog-product__body">'
    + '<div class="catalog-product__topline">' + catalogStoreLogoMarkup(item.store_chain_id) + '<span class="catalog-source-badge">Аналог</span></div>'
    + '<b>' + esc(item.display_name) + '</b>'
    + '<span class="catalog-product__meta">' + esc(item.brand || 'Бренд не указан') + ' · ' + esc(catalogPackageLabel(item)) + esc(availability) + '</span>'
    + '<strong class="' + (price ? 'catalog-price-value' : 'catalog-price-missing') + '">' + priceText + '</strong>'
    + link
    + '</div></article>';
}

function catalogRowMarkup(row, sid) {
  const skus = catalogStoreProducts(row);
  const offer = catalogPriceOffer(row);
  const currentSkus = skus.filter((sku) => !catalogIsOutOfStock(sku));
  const matchedSku = currentSkus.find((sku) => catalogOfferMatchesSku(sku, offer)) || null;
  const pieces = [];
  if (matchedSku) pieces.push(catalogSkuMarkup(row, matchedSku, offer));
  else if (offer) pieces.push(catalogLiveOfferMarkup(row, offer, sid));

  for (const sku of currentSkus) {
    if (sku.id === (matchedSku && matchedSku.id)) continue;
    pieces.push(catalogSkuMarkup(row, sku, null));
  }

  const outOfStock = skus.length > 0 && currentSkus.length === 0;
  const hasSelectedStoreProduct = currentSkus.length > 0 || !!offer;
  let analogs = '';
  if (!hasSelectedStoreProduct) {
    const alternatives = catalogAlternatives(row).filter((item) => !catalogIsOutOfStock(item)).slice(0, 3);
    analogs = alternatives.length
      ? '<div class="catalog-analogs"><div class="catalog-analogs__title">' + (outOfStock ? 'В выбранном магазине нет в наличии. Подходящие варианты в других сетях' : 'В выбранной сети товар не найден. Аналоги в других сетях') + '</div>' + alternatives.map(catalogAlternativeMarkup).join('') + '</div>'
      : '<p class="catalog-missing-note">' + (outOfStock ? 'В выбранном магазине товара сейчас нет' : 'Пока нет подтверждённого товара или аналога в подключённых каталогах') + '</p>';
  }

  if (hasSelectedStoreProduct && pieces.length === 0) {
    pieces.push('<p class="catalog-missing-note">Карточка товара есть, но цена ещё не подтверждена</p>');
  }

  return '<section class="catalog-row">'
    + '<div class="catalog-row__heading"><div><h3>' + esc(row.name) + '</h3><span>' + esc(row.category || 'Продукты') + '</span></div>'
    + '<span class="catalog-row__qty">' + (hasSelectedStoreProduct ? 'В выбранной сети' : analogs ? 'Нужна замена' : 'Нет карточки') + '</span></div>'
    + pieces.join('')
    + analogs
    + '</section>';
}

function catalogSummaryMarkup() {
  if (STORE_CATALOG.status === 'loading') return 'Загружаем товары выбранной сети…';
  if (STORE_CATALOG.status === 'error') return 'Не удалось загрузить каталог: ' + esc(STORE_CATALOG.error);
  if (STORE_LIVE_PRICES.status === 'loading') return 'Карточки загружены. Получаем актуальные цены…';
  if (STORE_LIVE_PRICES.status === 'error') return 'Карточки загружены, но цены не ответили: ' + esc(STORE_LIVE_PRICES.error);
  if (STORE_LIVE_PRICES.live > 0) {
    const where = STORE_LIVE_PRICES.location
      ? ' · ' + STORE_LIVE_PRICES.location.city + ', ' + STORE_LIVE_PRICES.location.address
      : '';
    return STORE_LIVE_PRICES.live + ' актуальных цен из ' + STORE_LIVE_PRICES.total + ' проверок · ' + esc(storeName(STORE_LIVE_PRICES.store)) + where + ' · ' + catalogPriceUpdatedLabel();
  }
  if (STORE_LIVE_PRICES.reason === 'no_live_source') return 'Карточки товаров доступны. Автоматический источник актуальных цен для этой сети ещё не подключён.';
  return 'Карточки товаров доступны. Актуальные цены пока не получены.';
}

function viewPrices() {
  const sid = storeId();
  const q = PRICE_QUERY.trim().toLowerCase();
  const allItems = STORE_CATALOG.items;
  const matches = (row) => {
    const variants = catalogStoreProducts(row).concat(catalogAlternatives(row));
    const text = [row.name, row.category, ...variants.map((item) => item.display_name), ...variants.map((item) => item.brand || '')].join(' ').toLowerCase();
    return !q || text.includes(q);
  };
  const hasEvidence = (row) => Number(row.store_product_count) > 0
    || catalogAlternatives(row).length > 0
    || !!catalogPriceOffer(row);
  const rows = allItems.filter((row) => matches(row) && (q || hasEvidence(row)));
  const groups = new Map();
  for (const row of rows) {
    const category = row.category || 'Другие продукты';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(row);
  }
  const groupMarkup = [...groups.entries()].map(([category, items]) =>
    '<div class="catalog-category"><h2>' + esc(category) + '</h2>' + items.map((item) => catalogRowMarkup(item, sid)).join('') + '</div>'
  ).join('');
  const notLoaded = Math.max(0, allItems.length - rows.length);
  return '<section class="prices catalog-page">'
    + '<div class="card catalog-status">'
    + '<div class="row between"><div><h1 class="h2">Товары и цены</h1><p class="sub mt8">' + esc(storeName(sid)) + ' · фото, фасовка, цена и аналоги</p></div>'
    + '<button class="btn btn--ghost btn--sm" data-act="reload-catalog" ' + (STORE_CATALOG.status === 'loading' || STORE_LIVE_PRICES.status === 'loading' ? 'disabled' : '') + '>↻ Обновить</button></div>'
    + '<p class="small muted mt8" aria-live="polite">' + catalogSummaryMarkup() + '</p>'
    + '<p class="small muted mt8">Показываем только цены из магазина или сохранённых ценовых наблюдений. Расчётная цена меню не выдаётся за цену на полке.</p>'
    + '</div>'
    + '<div class="searchbox" style="margin-top:0"><span>🔎</span><input id="price-search" value="' + esc(PRICE_QUERY) + '" placeholder="Найти продукт… " autocomplete="off"></div>'
    + (groupMarkup || (STORE_CATALOG.status === 'loading' ? '<div class="empty">Загружаем каталог…</div>' : '<div class="empty"><div class="empty__ico">🛒</div><h2 class="h2">Пока нет карточек товаров</h2><p class="sub">Для этой сети ещё не добавлены подтверждённые товары или аналоги.</p></div>'))
    + (notLoaded > 0 && !q ? '<p class="small muted center">Ещё ' + notLoaded + ' базовых продуктов пока не имеют подтверждённых карточек в подключённых сетях.</p>' : '')
    + '</section>';
}

// ---- profile

// ---- profile --------------------------------------------------------------
function viewProfile() {
  const e = answer('eaters', { adults: 1, children: 0, servings: 1 });
  const account = AUTH_SESSION?.user;
  const syncMessage = ACCOUNT_SYNC_STATUS === 'error'
    ? `Ошибка синхронизации: ${esc(ACCOUNT_SYNC_ERROR)}`
    : ACCOUNT_SYNC_STATUS === 'synced'
      ? 'Данные аккаунта сохранены в облаке.'
      : ACCOUNT_SYNC_STATUS === 'syncing'
        ? 'Синхронизируем данные с облаком…'
        : 'Проверяем облачное сохранение…';
  const accountCard = account
    ? `<div class="card"><h2 class="h2">Аккаунт</h2><p class="sub mt12">${esc(account.name || account.email || 'Вход выполнен')}</p><p class="small" id="account-sync-status" role="status" aria-live="polite" style="${ACCOUNT_SYNC_STATUS === 'error' ? 'color:#b42318' : ''}">${syncMessage}</p><button class="btn btn--soft btn--sm" id="account-sync-retry" data-act="sync-retry" ${ACCOUNT_SYNC_STATUS === 'error' ? '' : 'hidden'}>Повторить синхронизацию</button><button class="btn btn--ghost btn--sm" data-act="signout">Выйти</button></div>`
    : `<div class="card"><h2 class="h2">Сохрани свой прогресс</h2><p class="sub mt12">Создай аккаунт, чтобы сохранять параметры и настройки в своём аккаунте.</p><button class="btn btn--soft" data-act="auth">Войти или зарегистрироваться</button></div>`;
  const meals = parseArr(answer('meals', [])).map((m) => (MEAL[m] || [m])[0]).join(', ');
  const diet = parseArr(answer('diet', [])).map((d) => DIET_LABEL[d] || d).join(', ');
  const a = J(eng.analytics()) || {};
  const f = a.funnel || {};
  const maxf = Math.max(1, f.quiz_start || 0, f.quiz_complete || 0, f.plan_generated || 0);
  const bar = (label, v) => `
    <div class="funnel__row"><span>${label}</span><span class="funnel__bar"><i style="width:${Math.round(((v || 0) / maxf) * 100)}%"></i></span><b style="text-align:right">${v || 0}</b></div>`;
  return `
    <section class="profile">
      ${accountCard}
      <div class="card">
        <h1 class="h2">Мои параметры</h1>
        <dl class="kv mt12">
          <dt>Магазин</dt><dd>${esc(storeName())}</dd>
          <dt>Семья</dt><dd>${e.adults} взр.${e.children ? `, ${e.children} дет.` : ''}</dd>
          <dt>Приёмы пищи</dt><dd>${esc(meals || '—')}</dd>
          <dt>Дней</dt><dd>${parseArr(answer('days', [])).length}</dd>
          <dt>Питание</dt><dd>${esc(diet || '—')}</dd>
          <dt>Бюджет</dt><dd>${rub(Number(answer('budget', 5500)))}</dd>
          <dt>Сохранённых блюд</dt><dd>${LIKED.size}</dd>
        </dl>
        <div class="row mt12" style="gap:8px">
          <button class="btn btn--soft btn--sm grow" data-act="edit-quiz">✏️ Изменить</button>
          <button class="btn btn--danger btn--sm grow" data-act="restart">Начать заново</button>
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
        <button class="btn" data-act="paywall">${PLUS ? 'Управление подпиской' : 'Подключить за 299 ₽/мес'}</button>
      </div>

      <div class="card">
        <h2 class="h2">Аналитика</h2>
        <p class="sub">Воронка квиза и выбор магазинов (локально, без передачи данных).</p>
        <div class="funnel mt12">
          ${bar('Начали квиз', f.quiz_start)}
          ${bar('Завершили', f.quiz_complete)}
          ${bar('Собрали план', f.plan_generated)}
          ${bar('Открыли список', f.shoplist_open)}
          ${bar('Открыли рецепт', f.recipe_open)}
        </div>
        <dl class="kv mt12">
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
        <button class="sheet__close" data-act="close-sheet" aria-label="Закрыть">✕</button>
        <div class="paywall">
          <h2 class="h1">Лёгкость Плюс</h2>
          <div class="paywall__price">299 ₽ <small>в месяц · 7 дней бесплатно</small></div>
          <ul>
            <li>Сравнение смет по всем 13 магазинам</li>
            <li>Планирование 5 ужинов на 2 готовки</li>
            <li>ИИ-меню с отдельными пожеланиями</li>
            <li>Отключение рекламы</li>
          </ul>
          <p class="small muted">Базовое меню и список покупок остаются бесплатными.</p>
          ${PLUS
            ? '<button class="btn btn--danger" data-act="plus-off">Отключить Плюс</button>'
            : '<button class="btn" data-act="plus-on">Попробовать 7 дней бесплатно</button>'}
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
    ANIMATE_STEP = true;
    render();
    window.scrollTo({ top: 0 });
  },
  async next() {
    const r = J(eng.next());
    if (r && r.done) { syncState(); return startBuild(); }
    STEP = r;
    ANIMATE_STEP = true;
    persist();
    render();
    window.scrollTo({ top: 0 });
  },
  'pick-store'(el) {
    STEP = J(eng.set_value(STEP.index, JSON.stringify(el.dataset.id)));
    render();
  },
  toggle(el) {
    const id = el.dataset.id;
    const arr = parseArr(J(STEP.value));
    const next = arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
    STEP = J(eng.set_value(STEP.index, JSON.stringify(next)));
    syncState();
    render();
  },
  count(el) {
    const v = J(STEP.value) || { adults: 1, children: 0, servings: 1 };
    const key = el.dataset.key;
    v[key] = Math.max(0, (v[key] || 0) + Number(el.dataset.delta));
    STEP = J(eng.set_value(STEP.index, JSON.stringify(v)));
    syncState();
    render();
  },
  'cal-mode'(el) {
    const v = J(STEP.value) || { mode: 'none', target: 2000 };
    v.mode = el.dataset.id;
    STEP = J(eng.set_value(STEP.index, JSON.stringify(v)));
    render();
  },
  'cal-target'(el) {
    const v = J(STEP.value) || { mode: 'goal', target: 2000 };
    v.target = Math.min(4500, Math.max(1000, v.target + Number(el.dataset.delta)));
    STEP = J(eng.set_value(STEP.index, JSON.stringify(v)));
    render();
  },
  'pantry-tab'(el) { PANTRY_TAB = el.dataset.id; render(); },
  tab(el) {
    TAB = el.dataset.tab;
    if (TAB === 'shop') eng.track('shoplist_open');
    if (TAB === 'swipe') DECK_LOADED = false;
    persist();
    renderApp();
    window.scrollTo({ top: 0 });
  },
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
    if (now && now.recipe_id !== before) toast(`Заменили на «${now.name}»`);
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
  'reload-catalog'() { loadStoreCatalog(storeId(), true); renderTab(); },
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
  auth() { openAuth('signin'); },
  'auth-close'(el, e) { if (el.classList.contains('sheet-back') && e.target !== el) return; sheetRoot.innerHTML = ''; },
  'auth-mode'(el) { openAuth(el.dataset.mode); },
  'auth-submit'() { submitAuth(); },
  'sync-retry'() { retryAccountSync(); },
  signout() { signOut(); },
  restart() {
    localStorage.removeItem(LS_KEY);
    STEP = J(eng.reset());
    PLAN = null; CHECKED = {}; DECK = []; DECK_LOADED = false; MATRIX = null;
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

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'budget-range') {
    const v = Number(t.value);
    const def = STEP.def;
    t.style.setProperty('--pct', `${((v - def.min) / (def.max - def.min)) * 100}%`);
    STEP = J(eng.set_value(STEP.index, String(v)));
    const box = document.querySelector('.budget__value');
    if (box) box.innerHTML = `${nf0.format(v)}<small>₽</small>`;
    updateBudgetStats();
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
  if (e.key !== 'Escape') return;
  if (COOK) { ACTIONS['cook-close'](); return; }
  sheetRoot.innerHTML = '';
  LAST_RECIPE = null;
});

boot();
