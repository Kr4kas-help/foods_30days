// Лёгкость — design data: icons, illustrations, hints and brand marks.
// Pure data (no DOM access), imported by the view layer.

export const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
  cart: '<path d="M3 4h2.2l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.2L21 7.5H6"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/>',
  tag: '<path d="M3.5 12.6V5.5a2 2 0 0 1 2-2h7.1a2 2 0 0 1 1.4.6l7 7a2 2 0 0 1 0 2.8l-6.6 6.6a2 2 0 0 1-2.8 0l-7-7a2 2 0 0 1-.6-1.4z"/><circle cx="8.2" cy="8.2" r="1.3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-3.6 3.7-5.5 7.5-5.5s6.7 1.9 7.5 5.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2.5 2.5 0 0 0-2.5-2.5h-6a2.5 2.5 0 0 0-2.5 2.5v6a2.5 2.5 0 0 0 2.5 2.5h2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
  edit: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M14.5 6l3 3"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
};

export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

// ---------------------------------------------------------------- kitchen
// Flat illustrations for the "Что есть на кухне?" step (viewBox 160×120).
const INK = '#2A241D';
const S = `stroke="${INK}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;
export const KITCHEN_ART = {
  stove: `
    <ellipse cx="80" cy="106" rx="64" ry="5" fill="${INK}" opacity=".08"/>
    <path d="M44 88c0-5 3-6 3-10 3 3 5 5 5 10z" fill="#FFB42B" stroke="${INK}" stroke-width="2"/>
    <path d="M54 88c0-5 3-6 3-10 3 3 5 5 5 10z" fill="#FF7A3D" stroke="${INK}" stroke-width="2"/>
    <path d="M64 88c0-5 3-6 3-10 3 3 5 5 5 10z" fill="#FFB42B" stroke="${INK}" stroke-width="2"/>
    <path d="M36 46h48v24a8 8 0 0 1-8 8H44a8 8 0 0 1-8-8z" fill="#FF7A3D" ${S}/>
    <path d="M36 54h48" ${S}/>
    <path d="M36 52h-7a3 3 0 0 0 0 6h7M84 52h7a3 3 0 0 1 0 6h-7" fill="#FF7A3D" ${S}/>
    <path d="M38 46c2-10 12-14 22-14s20 4 22 14z" fill="#FFB42B" ${S}/>
    <circle cx="60" cy="29" r="4" fill="${INK}"/>
    <path d="M50 20c-3-4 3-6 0-10M60 18c-3-4 3-6 0-10M70 20c-3-4 3-6 0-10" stroke="#B9B0A2" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <path d="M108 88c0-5 2-6 2-10 2 3 4 5 4 10z" fill="#FFB42B" stroke="${INK}" stroke-width="2"/>
    <path d="M118 88c0-5 2-6 2-10 2 3 4 5 4 10z" fill="#FF7A3D" stroke="${INK}" stroke-width="2"/>
    <path d="M128 88c0-5 2-6 2-10 2 3 4 5 4 10z" fill="#FFB42B" stroke="${INK}" stroke-width="2"/>
    <path d="M100 68h40l-4 12a4 4 0 0 1-4 3h-24a4 4 0 0 1-4-3z" fill="#E9E3D9" ${S}/>
    <path d="M140 71h12" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
    <rect x="16" y="88" width="128" height="14" rx="6" fill="#2F2A24" ${S}/>
    <path d="M30 95h8M76 95h8M98 95h4" stroke="#6B6358" stroke-width="2.6" stroke-linecap="round"/>`,
  oven: `
    <defs><linearGradient id="g-oven" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFC24B"/><stop offset="1" stop-color="#FF7A3D"/></linearGradient></defs>
    <ellipse cx="80" cy="113" rx="58" ry="4" fill="${INK}" opacity=".08"/>
    <rect x="24" y="12" width="112" height="98" rx="10" fill="#fff" ${S}/>
    <path d="M24 36h112" ${S}/>
    <circle cx="42" cy="24" r="5" fill="#E9E3D9" stroke="${INK}" stroke-width="2.2"/>
    <circle cx="60" cy="24" r="5" fill="#E9E3D9" stroke="${INK}" stroke-width="2.2"/>
    <rect x="98" y="18" width="24" height="12" rx="3" fill="#2F2A24"/>
    <path d="M103 24h3M109 24h3M115 24h3" stroke="#FFB42B" stroke-width="2.4" stroke-linecap="round"/>
    <rect x="36" y="42" width="88" height="6" rx="3" fill="#E9E3D9" stroke="${INK}" stroke-width="2.2"/>
    <rect x="36" y="54" width="88" height="46" rx="7" fill="#2F2A24" ${S}/>
    <rect x="42" y="60" width="76" height="34" rx="4" fill="url(#g-oven)"/>
    <path d="M56 84c1-9 6-13 12-13h24c6 0 11 4 12 13z" fill="#FFF4DF" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M52 88h56" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
  microwave: `
    <ellipse cx="80" cy="108" rx="64" ry="4" fill="${INK}" opacity=".08"/>
    <rect x="14" y="28" width="132" height="74" rx="10" fill="#fff" ${S}/>
    <rect x="24" y="38" width="76" height="54" rx="7" fill="#2F2A24" ${S}/>
    <rect x="30" y="44" width="64" height="42" rx="4" fill="#463F36"/>
    <path d="M50 76c1-10 5-14 12-14s11 4 12 14z" fill="#FF7A3D" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M44 80h36" stroke="#E9E3D9" stroke-width="3" stroke-linecap="round"/>
    <rect x="104" y="40" width="5" height="50" rx="2.5" fill="#E9E3D9" stroke="${INK}" stroke-width="2"/>
    <rect x="116" y="38" width="20" height="13" rx="3" fill="#2F2A24"/>
    <path d="M121 44.5h2.5M126.5 44.5h2.5M131.5 44.5h1" stroke="#FFB42B" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="121" cy="62" r="3" fill="#E9E3D9" stroke="${INK}" stroke-width="1.8"/>
    <circle cx="131" cy="62" r="3" fill="#E9E3D9" stroke="${INK}" stroke-width="1.8"/>
    <circle cx="121" cy="73" r="3" fill="#E9E3D9" stroke="${INK}" stroke-width="1.8"/>
    <circle cx="131" cy="73" r="3" fill="#E9E3D9" stroke="${INK}" stroke-width="1.8"/>
    <rect x="116" y="83" width="20" height="9" rx="4.5" fill="#FF7A3D" stroke="${INK}" stroke-width="2"/>`,
  multicooker: `
    <ellipse cx="80" cy="111" rx="54" ry="4" fill="${INK}" opacity=".08"/>
    <path d="M100 26c-3-4 3-6 0-10M110 28c-3-4 3-6 0-10" stroke="#B9B0A2" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <path d="M34 60h92v26c0 14-10 22-24 22H58c-14 0-24-8-24-22z" fill="#fff" ${S}/>
    <path d="M32 60c2-18 20-26 48-26s46 8 48 26z" fill="#E9E3D9" ${S}/>
    <rect x="66" y="26" width="28" height="9" rx="4.5" fill="${INK}"/>
    <circle cx="104" cy="46" r="3.2" fill="${INK}"/>
    <rect x="60" y="72" width="40" height="18" rx="5" fill="#2F2A24"/>
    <path d="M68 81h4M77 81h6M88 81h4" stroke="#FFB42B" stroke-width="3" stroke-linecap="round"/>
    <circle cx="47" cy="81" r="5" fill="#FF7A3D" stroke="${INK}" stroke-width="2"/>
    <circle cx="113" cy="81" r="5" fill="#E9E3D9" stroke="${INK}" stroke-width="2"/>`,
  toaster: `
    <ellipse cx="80" cy="108" rx="58" ry="4" fill="${INK}" opacity=".08"/>
    <path d="M50 60V38c-4-1-6-4-6-8 0-6 5-10 11-10h12c6 0 11 4 11 10 0 4-2 7-6 8v22z" fill="#F8D08A" ${S}/>
    <path d="M88 60V38c-4-1-6-4-6-8 0-6 5-10 11-10h12c6 0 11 4 11 10 0 4-2 7-6 8v22z" fill="#F8D08A" ${S}/>
    <path d="M28 64c0-9 7-16 16-16h72c9 0 16 7 16 16v30c0 4-3 7-7 7H35c-4 0-7-3-7-7z" fill="#FF7A3D" ${S}/>
    <path d="M132 74v18" ${S}/>
    <rect x="130" y="78" width="12" height="7" rx="3.5" fill="${INK}"/>
    <circle cx="48" cy="86" r="6" fill="#fff" stroke="${INK}" stroke-width="2.2"/>
    <path d="M48 86l3-3" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
    <rect x="38" y="101" width="12" height="5" rx="2.5" fill="${INK}"/>
    <rect x="110" y="101" width="12" height="5" rx="2.5" fill="${INK}"/>`,
};
export const kitchenArt = (id) =>
  `<svg class="art" viewBox="0 0 160 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${KITCHEN_ART[id] || ''}</svg>`;

// ------------------------------------------------------------------ stores
// Letter marks in the chain's brand colours (the real logos are trademarks,
// so the app shows a neutral monogram instead).
export const STORE_MARK = {
  magnit: { t: 'М', bg: '#E3122B', fg: '#fff' },
  pyaterochka: { t: '5', bg: '#FFFFFF', fg: '#E30613', ring: '#F3C9CC' },
  chizhik: { t: 'Ч', bg: '#FFD400', fg: '#1B1B1B' },
  diksi: { t: 'Д', bg: '#7A3FB0', fg: '#fff' },
  perekrestok: { t: 'П', bg: '#0B7A3B', fg: '#fff' },
  lenta: { t: 'Л', bg: '#1F5FA8', fg: '#fff' },
  auchan: { t: 'А', bg: '#E2001A', fg: '#fff' },
  vkusvill: { t: 'ВВ', bg: '#2E7D32', fg: '#fff' },
  svetofor: { t: 'С', bg: '#FFD200', fg: '#1B1B1B' },
  verniy: { t: 'В', bg: '#0061A8', fg: '#fff' },
  monetka: { t: 'М', bg: '#C8102E', fg: '#fff' },
  okei: { t: 'О', bg: '#009CDE', fg: '#fff' },
  globus: { t: 'Г', bg: '#005BAC', fg: '#fff' },
};
/** Chains whose prices are read from their official site. */
export const LIVE_STORES = ['magnit', 'vkusvill'];

// -------------------------------------------------------------------- copy
export const HINT = {
  meals: { breakfast: 'утром', lunch: 'днём', dinner: 'вечером', snack: 'между едой' },
  technique: {
    stove: 'варка, жарка, тушение',
    oven: 'запеканки и запекание',
    microwave: 'быстрый разогрев',
    multicooker: 'томление без присмотра',
    toaster: 'тосты и бутерброды',
  },
  diet: {
    no_restrictions: 'ем всё',
    vegetarian: 'без мяса и рыбы',
    vegan: 'только растительное',
    fish_no_meat: 'рыба и морепродукты',
    keto: 'мало углеводов',
    high_protein: 'белок в каждом блюде',
    small_portions: 'лёгкие блюда',
    lean: 'без животных продуктов',
    mediterranean: 'овощи, рыба, масло',
    home_cooking: 'супы, каши, котлеты',
  },
  prefs: {
    quick: 'до 20 минут',
    one_pan: 'меньше посуды',
    batch: 'на 2–3 дня',
    family_fav: 'проверенные блюда',
    classic: 'как дома у мамы',
    fresh: 'овощи и зелень',
    fiber: 'крупы и овощи',
  },
  allergies: {
    none: 'ничего не исключаем',
    nuts: 'нажми, чтобы исключить',
    peanuts: 'нажми, чтобы исключить',
    eggs: 'нажми, чтобы исключить',
    gluten: 'нажми, чтобы исключить',
    soy: 'нажми, чтобы исключить',
    seafood: 'нажми, чтобы исключить',
    fish: 'нажми, чтобы исключить',
    sesame: 'нажми, чтобы исключить',
    milk: 'нажми, чтобы исключить',
  },
  calories: { none: 'считаем только бюджет', goal: 'подберём под цель' },
};

/** Options that are shown but cannot be chosen yet. */
export const SOON = { delivery_only: 'скоро' };

/** "Кто будет есть?" — ready-made examples; the counters below fine-tune them. */
export const FAMILY_PRESETS = [
  { id: 'solo', faces: '🧑', label: 'Один', hint: '1 взрослый', adults: 1, children: 0, servings: 1 },
  { id: 'couple', faces: '🧑🧑', label: 'Пара', hint: '2 взрослых', adults: 2, children: 0, servings: 1 },
  { id: 'one_child', faces: '🧑🧑🧒', label: 'Семья с ребёнком', hint: '2 взрослых и ребёнок', adults: 2, children: 1, servings: 1 },
  { id: 'two_children', faces: '🧑🧑🧒🧒', label: 'Семья с двумя детьми', hint: '2 взрослых и 2 ребёнка', adults: 2, children: 2, servings: 1 },
];

export const PANTRY_TABS = [['all', 'Все'], ['fresh', 'Свежее'], ['meat', 'Мясо'], ['dairy', 'Холодильник'], ['grocery', 'Бакалея']];
export const PANTRY_CAT = {
  mince: 'meat', sausage: 'meat',
  eggs: 'dairy', milk: 'dairy', cheese: 'dairy', sourcream: 'dairy',
  potato: 'fresh', onion: 'fresh', tomato: 'fresh', carrot: 'fresh', greens: 'fresh',
  garlic: 'fresh', avocado: 'fresh', cucumber: 'fresh',
  bread: 'grocery', rice: 'grocery', pasta: 'grocery', buckwheat: 'grocery', oatmeal: 'grocery',
  tea: 'grocery', oil: 'grocery', sugar: 'grocery', flour: 'grocery',
};

/** Extra words the product search understands (label → what to look for). */
export const SYNONYMS = {
  томаты: 'помидоры', томат: 'помидоры', мясо: 'говядина свинина', птица: 'курица индейка',
  огурцы: 'огурцы', яйцо: 'яйца', гриб: 'грибы', мед: 'мёд', перец: 'острое', зелень: 'кинза',
  рыба: 'рыба лосось', молоко: 'молоко', молочное: 'молоко', орех: 'орехи', арахис: 'арахис',
};
/** Products that are excluded on the "Есть аллергии?" step rather than here. */
export const CROSS_ALLERGY = ['молоко', 'орехи', 'арахис', 'глютен', 'соя', 'морепродукты', 'кунжут', 'яйца'];

export const DAY_SHORT = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];
export const DAY_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
export const MEAL = {
  breakfast: ['Завтрак', '☕'],
  lunch: ['Обед', '🍲'],
  dinner: ['Ужин', '🌙'],
  snack: ['Перекус', '🍎'],
};
