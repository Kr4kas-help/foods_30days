// Core engine: deterministic per-store pricing, constraint-based recipe
// filtering, budget-constrained weekly menu generation, cross-store price
// comparison, and the swipe (dating-style) card pool.
//
// Everything here is plain deterministic logic — no randomness, no network.
// Live prices fetched by the serverless proxy are passed in as `Overrides`.

use std::collections::{HashMap, HashSet};

use crate::data;
use crate::model::{
    MenuEntry, PlanResult, Product, ProductRow, Recipe, ShopItem, Store, StoreCompare, StorePrice,
    SwipeCard,
};

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

/// Deterministic pseudo-random jitter in [-0.04, 0.04] derived from the
/// store+product keys, so each store has a stable, believable price spread.
pub fn jitter(store_id: &str, product_id: &str) -> f64 {
    let mut h: u64 = 1469598103934665603; // FNV-1a 64-bit
    for b in store_id
        .bytes()
        .chain(std::iter::once(b':'))
        .chain(product_id.bytes())
    {
        h ^= b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    let r = (h % 1000) as f64 / 1000.0; // 0..1
    (r - 0.5) * 0.08
}

fn money(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// Catalogue price (₽) of a product in a given store.
pub fn price(store: &Store, p: &Product) -> f64 {
    money(p.base * store.factor * (1.0 + jitter(&store.id, &p.id)))
}

#[derive(Clone, Default)]
pub struct PriceOverride {
    pub price: f64,
    pub old: f64,
}

pub type Overrides = HashMap<String, PriceOverride>;

/// (unit price, old unit price, is live)
fn unit_price(store: &Store, p: &Product, ov: &Overrides) -> (f64, f64, bool) {
    match ov.get(&p.id) {
        Some(o) if o.price > 0.0 => (o.price, o.old, true),
        _ => {
            let pr = price(store, p);
            (pr, 0.0, false)
        }
    }
}

// ---------------------------------------------------------------------------
// Answer parsing
// ---------------------------------------------------------------------------

fn parse_value(s: &str) -> Option<serde_json::Value> {
    serde_json::from_str::<serde_json::Value>(s).ok()
}

fn as_array(answers: &HashMap<String, String>, key: &str) -> Vec<String> {
    match answers.get(key).and_then(|s| parse_value(s)) {
        Some(v) => v
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        None => Vec::new(),
    }
}

fn as_string(answers: &HashMap<String, String>, key: &str, default: &str) -> String {
    match answers.get(key) {
        Some(s) => match parse_value(s) {
            Some(v) => v.as_str().map(|x| x.to_string()).unwrap_or_else(|| default.to_string()),
            None => {
                let t = s.trim();
                if t.is_empty() {
                    default.to_string()
                } else {
                    t.to_string()
                }
            }
        },
        None => default.to_string(),
    }
}

fn as_number(answers: &HashMap<String, String>, key: &str, default: f64) -> f64 {
    match answers.get(key) {
        Some(s) => match parse_value(s) {
            Some(v) => v.as_f64().unwrap_or(default),
            None => s.trim().parse::<f64>().unwrap_or(default),
        },
        None => default,
    }
}

/// Everything the generator needs, extracted from the raw quiz answers.
pub struct Profile {
    pub store_id: String,
    pub budget: f64,
    pub factor: f64,
    pub days: Vec<u32>,
    pub meals: Vec<String>,
    pub pantry: HashSet<String>,
    pub diets: Vec<String>,
    pub techniques: Vec<String>,
    pub allergies: Vec<String>,
    pub dislikes: Vec<String>,
    pub prefs: Vec<String>,
    pub kcal_goal: Option<f64>,
}

pub fn profile(answers: &HashMap<String, String>) -> Profile {
    let days_labels = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
    let mut days: Vec<u32> = as_array(answers, "days")
        .iter()
        .filter_map(|d| days_labels.iter().position(|x| *x == d.as_str()).map(|i| i as u32))
        .collect();
    days.sort_unstable();
    days.dedup();
    if days.is_empty() {
        days = (0..7).collect();
    }

    let mut meals = as_array(answers, "meals");
    if meals.is_empty() {
        meals = vec!["breakfast".to_string(), "lunch".to_string()];
    }

    let eaters = answers
        .get("eaters")
        .and_then(|s| parse_value(s))
        .unwrap_or(serde_json::Value::Null);
    let adults = eaters
        .get("adults")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .clamp(1.0, 8.0);
    let children = eaters
        .get("children")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
        .clamp(0.0, 8.0);
    let servings = eaters
        .get("servings")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .clamp(1.0, 6.0);

    let diets = as_array(answers, "diet");
    let mut factor = (adults + 0.6 * children) * servings;
    if diets.iter().any(|d| d == "small_portions") {
        factor *= 0.75;
    }

    let cal = answers
        .get("calories")
        .and_then(|s| parse_value(s))
        .unwrap_or(serde_json::Value::Null);
    let kcal_goal = match cal.get("mode").and_then(|v| v.as_str()) {
        Some("goal") => cal.get("target").and_then(|v| v.as_f64()).filter(|t| *t > 0.0),
        _ => None,
    };

    Profile {
        store_id: as_string(answers, "store", "magnit"),
        budget: as_number(answers, "budget", 5500.0).clamp(500.0, 200000.0),
        factor,
        days,
        meals,
        pantry: as_array(answers, "pantry").into_iter().collect(),
        diets,
        techniques: as_array(answers, "technique"),
        allergies: as_array(answers, "allergies"),
        dislikes: as_array(answers, "dislikes"),
        prefs: as_array(answers, "prefs"),
        kcal_goal,
    }
}

// ---------------------------------------------------------------------------
// Constraint filtering
// ---------------------------------------------------------------------------

/// Is this dish allowed? Allergies and dislikes are hard constraints and are
/// never relaxed; diet / technique / cooking style can be relaxed by the
/// fallback ladder when a meal would otherwise have no candidates at all.
fn allowed(r: &Recipe, a: &Profile, use_prefs: bool, use_diet: bool, use_tech: bool) -> bool {
    if use_diet && !a.diets.is_empty() && !a.diets.iter().any(|d| d == "no_restrictions") {
        for d in &a.diets {
            if !r.diets.iter().any(|x| x == d) {
                return false;
            }
        }
    }
    if use_tech && !a.techniques.is_empty() && !a.techniques.iter().any(|t| t == &r.technique) {
        return false;
    }
    if !a.allergies.is_empty() && !a.allergies.iter().any(|x| x == "none") {
        for al in &a.allergies {
            if r.allergens.iter().any(|x| x == al) {
                return false;
            }
        }
    }
    for d in &a.dislikes {
        if r.dislikes.iter().any(|x| x == d) {
            return false;
        }
    }
    if use_prefs && !a.prefs.is_empty() {
        let mut ok = false;
        for p in &a.prefs {
            if r.prefs.iter().any(|x| x == p) {
                ok = true;
                break;
            }
        }
        if !ok {
            return false;
        }
    }
    true
}

/// Strict pool: every constraint applied. Used for search and the swipe deck.
pub fn filter_recipes(a: &Profile) -> Vec<Recipe> {
    data::recipes()
        .into_iter()
        .filter(|r| allowed(r, a, true, true, true))
        .collect()
}

/// Candidates for one meal slot, with a fallback ladder so the plan is never
/// empty: strict → drop cooking style → drop diet. Allergies, dislikes and
/// kitchen equipment are never relaxed. Dishes swiped left are always
/// excluded; liked dishes come first.
fn candidates_for(
    a: &Profile,
    meal: &str,
    liked: &[String],
    rejected: &[String],
) -> Vec<Recipe> {
    // Kitchen equipment is a hard constraint and is never relaxed; only the
    // cooking style and then the diet give way when a meal would be empty.
    let levels: [(bool, bool); 3] = [(true, true), (false, true), (false, false)];
    let per_meal_cap = a.kcal_goal.map(|t| t / (a.meals.len().max(1) as f64) * 1.5);
    for cap in [per_meal_cap, None] {
        for (use_prefs, use_diet) in levels {
            let mut list: Vec<Recipe> = data::recipes()
                .into_iter()
                .filter(|r| r.category == meal)
                .filter(|r| !rejected.iter().any(|x| x == &r.id))
                .filter(|r| allowed(r, a, use_prefs, use_diet, true))
                .filter(|r| match cap {
                    Some(c) => (r.kcal as f64) <= c,
                    None => true,
                })
                .collect();
            if !list.is_empty() {
                list.sort_by_key(|r| !liked.iter().any(|x| x == &r.id));
                if let Some(goal) = a.kcal_goal {
                    // With a daily calorie goal the dishes closest to the
                    // per-meal share come first (liked dishes stay in front),
                    // so the week is built around the target, not just capped.
                    let share = goal / (a.meals.len().max(1) as f64);
                    let liked_n = list
                        .iter()
                        .take_while(|r| liked.iter().any(|x| x == &r.id))
                        .count();
                    let mut rest: Vec<Recipe> = list.split_off(liked_n);
                    rest.sort_by(|x, y| {
                        let dx = (x.kcal as f64 - share).abs();
                        let dy = (y.kcal as f64 - share).abs();
                        dx.partial_cmp(&dy).unwrap_or(std::cmp::Ordering::Equal)
                    });
                    list.extend(rest);
                }
                return list;
            }
        }
    }
    Vec::new()
}

// ---------------------------------------------------------------------------
// Generation context
// ---------------------------------------------------------------------------

fn product_map() -> HashMap<String, Product> {
    data::products().into_iter().map(|p| (p.id.clone(), p)).collect()
}

pub fn store_by_id(id: &str) -> Store {
    let all = data::stores();
    all.iter()
        .find(|s| s.id == id)
        .cloned()
        .unwrap_or_else(|| all[0].clone())
}

/// Shopping quantities are rounded UP to what can actually be bought:
/// whole packs / pieces, 10 g for weight, 0.1 kg / 0.1 l for volume.
fn round_qty(q: f64, unit: &str) -> f64 {
    let step = match unit {
        "г" => 10.0,
        "кг" | "л" => 0.1,
        _ => 1.0,
    };
    let v = (q / step - 1e-9).ceil() * step;
    (v * 100.0).round() / 100.0
}

/// Cost of cooking this dish once for the whole family. Pantry items are free.
fn dish_cost(
    r: &Recipe,
    a: &Profile,
    pmap: &HashMap<String, Product>,
    store: &Store,
    ov: &Overrides,
) -> f64 {
    let scale = a.factor / r.serves.max(0.5);
    let mut c = 0.0;
    for ing in &r.ingredients {
        if a.pantry.contains(&ing.product) {
            continue;
        }
        if let Some(p) = pmap.get(&ing.product) {
            let (up, _, _) = unit_price(store, p, ov);
            c += ing.qty * scale * up;
        }
    }
    c
}

struct Ctx {
    store: Store,
    pmap: HashMap<String, Product>,
    cands: Vec<Recipe>,
    slots: Vec<(u32, String)>,
    slot_cands: Vec<Vec<usize>>,
    /// how many leading candidates of each slot are liked dishes
    slot_liked: Vec<usize>,
    costs: Vec<f64>,
}

fn context(a: &Profile, ov: &Overrides, liked: &[String], rejected: &[String]) -> Ctx {
    let store = store_by_id(&a.store_id);
    let pmap = product_map();

    let mut cands: Vec<Recipe> = Vec::new();
    let mut meal_idx: HashMap<String, Vec<usize>> = HashMap::new();
    let mut meal_liked: HashMap<String, usize> = HashMap::new();
    for m in &a.meals {
        let list = candidates_for(a, m, liked, rejected);
        let base = cands.len();
        let idx: Vec<usize> = (0..list.len()).map(|i| base + i).collect();
        // candidates_for puts liked dishes first, so this is a prefix count
        let lk = list
            .iter()
            .take_while(|r| liked.iter().any(|x| x == &r.id))
            .count();
        cands.extend(list);
        meal_idx.insert(m.clone(), idx);
        meal_liked.insert(m.clone(), lk);
    }

    let mut slots: Vec<(u32, String)> = Vec::new();
    let mut slot_cands: Vec<Vec<usize>> = Vec::new();
    let mut slot_liked: Vec<usize> = Vec::new();
    for &d in &a.days {
        for m in &a.meals {
            if let Some(list) = meal_idx.get(m) {
                if !list.is_empty() {
                    slots.push((d, m.clone()));
                    slot_cands.push(list.clone());
                    slot_liked.push(meal_liked.get(m).copied().unwrap_or(0));
                }
            }
        }
    }

    let costs: Vec<f64> = cands
        .iter()
        .map(|r| dish_cost(r, a, &pmap, &store, ov))
        .collect();

    Ctx {
        store,
        pmap,
        cands,
        slots,
        slot_cands,
        slot_liked,
        costs,
    }
}

fn slot_key(day: u32, meal: &str) -> String {
    format!("{}-{}", day, meal)
}

/// Variety-first assignment, then a greedy descent until the week fits the
/// budget. Manual swaps ("Заменить") are honoured first. `variant` rotates the
/// starting dish so "собрать другой вариант" gives a genuinely different week.
fn assign(
    ctx: &Ctx,
    swaps: &HashMap<String, String>,
    variant: u32,
    limit: f64,
) -> Vec<usize> {
    let mut chosen: Vec<usize> = (0..ctx.slots.len())
        .map(|i| {
            let list = &ctx.slot_cands[i];
            let day = ctx.slots[i].0 as usize;
            let lk = ctx.slot_liked[i].min(list.len());
            let rest = list.len() - lk;
            if day < lk {
                // liked dishes always open the week, in every variant
                list[day]
            } else if rest > 0 {
                list[lk + (day - lk + variant as usize) % rest]
            } else {
                list[day % list.len()]
            }
        })
        .collect();

    for (i, (d, m)) in ctx.slots.iter().enumerate() {
        if let Some(id) = swaps.get(&slot_key(*d, m)) {
            if let Some(&ci) = ctx.slot_cands[i].iter().find(|&&ci| ctx.cands[ci].id == *id) {
                chosen[i] = ci;
            }
        }
    }

    let usage = |ch: &Vec<usize>, ci: usize| -> usize { ch.iter().filter(|&&x| x == ci).count() };

    let mut guard = 0;
    while guard < 400 {
        guard += 1;
        let total: f64 = chosen.iter().map(|&ci| ctx.costs[ci]).sum();
        if total <= limit {
            break;
        }
        let mut best: Option<(usize, f64, usize)> = None;
        for i in 0..chosen.len() {
            let cur = chosen[i];
            let mut pick: Option<usize> = None;
            for &ci in &ctx.slot_cands[i] {
                if ci == cur || usage(&chosen, ci) >= 3 {
                    continue;
                }
                if pick.map_or(true, |p| ctx.costs[ci] < ctx.costs[p]) {
                    pick = Some(ci);
                }
            }
            if pick.is_none() {
                for &ci in &ctx.slot_cands[i] {
                    if ci == cur {
                        continue;
                    }
                    if pick.map_or(true, |p| ctx.costs[ci] < ctx.costs[p]) {
                        pick = Some(ci);
                    }
                }
            }
            if let Some(ci) = pick {
                let saving = ctx.costs[cur] - ctx.costs[ci];
                if saving > 0.01 {
                    let better = match best {
                        None => true,
                        Some((_, s, _)) => saving > s,
                    };
                    if better {
                        best = Some((i, saving, ci));
                    }
                }
            }
        }
        match best {
            Some((i, _, ci)) => chosen[i] = ci,
            None => break,
        }
    }
    chosen
}

fn assemble(
    ctx: &Ctx,
    a: &Profile,
    chosen: &[usize],
    liked: &[String],
    ov: &Overrides,
) -> PlanResult {
    let mut menu: Vec<MenuEntry> = Vec::new();
    let mut agg: HashMap<String, f64> = HashMap::new();

    for (i, (d, m)) in ctx.slots.iter().enumerate() {
        let r = &ctx.cands[chosen[i]];
        let scale = a.factor / r.serves.max(0.5);
        for ing in &r.ingredients {
            *agg.entry(ing.product.clone()).or_insert(0.0) += ing.qty * scale;
        }
        menu.push(MenuEntry {
            day: *d,
            meal: m.clone(),
            recipe_id: r.id.clone(),
            name: r.name.clone(),
            emoji: r.emoji.clone(),
            image_key: r.image_key.clone(),
            kcal: r.kcal,
            time: r.prep_min + r.cook_min,
            batch: r.prefs.iter().any(|p| p == "batch"),
            liked: liked.iter().any(|x| x == &r.id),
        });
    }

    for pid in &a.pantry {
        agg.remove(pid);
    }

    let mut shopping: Vec<ShopItem> = Vec::new();
    for (pid, q) in agg.iter() {
        let p = match ctx.pmap.get(pid) {
            Some(p) => p,
            None => continue,
        };
        let qty = round_qty(*q, &p.unit);
        if qty <= 0.0 {
            continue;
        }
        let (up, old, live) = unit_price(&ctx.store, p, ov);
        shopping.push(ShopItem {
            product: p.id.clone(),
            name: p.name.clone(),
            emoji: p.emoji.clone(),
            qty,
            unit: p.unit.clone(),
            category: p.category.clone(),
            price: money(qty * up),
            unit_price: up,
            old_unit_price: old,
            live,
        });
    }
    shopping.sort_by(|x, y| x.category.cmp(&y.category).then(x.name.cmp(&y.name)));

    let total: f64 = shopping.iter().map(|s| s.price).sum();
    let portions = ((a.days.len() as f64) * (a.meals.len() as f64) * a.factor)
        .round()
        .max(1.0) as u32;
    let per_portion = money(total / (portions as f64));
    let liked_used = menu.iter().filter(|e| e.liked).count() as u32;

    let mut compare: Vec<StoreCompare> = Vec::new();
    for s in data::stores() {
        let is_sel = s.id == ctx.store.id;
        let mut t = 0.0;
        for item in &shopping {
            if let Some(p) = ctx.pmap.get(&item.product) {
                let up = if is_sel {
                    item.unit_price
                } else {
                    price(&s, p)
                };
                t += item.qty * up;
            }
        }
        compare.push(StoreCompare {
            store_id: s.id.clone(),
            name: s.name.clone(),
            color: s.color.clone(),
            total: money(t),
            fits: t <= a.budget,
            live: is_sel && shopping.iter().any(|i| i.live),
        });
    }
    compare.sort_by(|x, y| {
        x.total
            .partial_cmp(&y.total)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let missing_meals: Vec<String> = a
        .meals
        .iter()
        .filter(|m| !ctx.slots.iter().any(|(_, sm)| sm == *m))
        .cloned()
        .collect();

    PlanResult {
        store_id: ctx.store.id.clone(),
        budget: a.budget,
        total: money(total),
        savings: money(a.budget - total),
        positions: shopping.len(),
        per_portion,
        portions,
        days: a.days.len() as u32,
        over_budget: total > a.budget + 0.01,
        missing_meals,
        liked_used,
        menu,
        shopping,
        compare,
    }
}

/// Build the full weekly plan from the quiz answers.
pub fn generate(
    a: &Profile,
    ov: &Overrides,
    liked: &[String],
    rejected: &[String],
    swaps: &HashMap<String, String>,
    variant: u32,
) -> PlanResult {
    let ctx = context(a, ov, liked, rejected);
    // Rounding up to whole packs adds a few percent, so tighten the limit
    // step by step until the rounded basket really fits the budget.
    let mut res = assemble(&ctx, a, &assign(&ctx, swaps, variant, a.budget), liked, ov);
    for m in [0.97, 0.94, 0.90, 0.85, 0.80] {
        if !res.over_budget {
            break;
        }
        let chosen = assign(&ctx, swaps, variant, a.budget * m);
        res = assemble(&ctx, a, &chosen, liked, ov);
    }
    res
}

/// Pick a replacement dish for one slot: the next suitable dish (liked first)
/// that keeps the week inside the budget; if nothing fits, the cheapest one.
pub fn pick_replacement(
    a: &Profile,
    ov: &Overrides,
    liked: &[String],
    rejected: &[String],
    swaps: &HashMap<String, String>,
    variant: u32,
    day: u32,
    meal: &str,
    current: &str,
) -> Option<String> {
    let ctx = context(a, ov, liked, rejected);
    let chosen = assign(&ctx, swaps, variant, a.budget);
    let i = ctx
        .slots
        .iter()
        .position(|(d, m)| *d == day && m == meal)?;
    let cur = chosen[i];
    let total: f64 = chosen.iter().map(|&ci| ctx.costs[ci]).sum();
    let slack = a.budget - total;

    let used = |ci: usize| -> usize { chosen.iter().filter(|&&x| x == ci).count() };

    let mut fitting: Option<usize> = None;
    let mut cheapest: Option<usize> = None;
    for &ci in &ctx.slot_cands[i] {
        if ctx.cands[ci].id == current {
            continue;
        }
        let delta = ctx.costs[ci] - ctx.costs[cur];
        if cheapest.map_or(true, |c| ctx.costs[ci] < ctx.costs[c]) {
            cheapest = Some(ci);
        }
        if delta <= slack + 0.01 && used(ci) < 2 && fitting.is_none() {
            fitting = Some(ci);
        }
    }
    if fitting.is_none() {
        for &ci in &ctx.slot_cands[i] {
            if ctx.cands[ci].id == current {
                continue;
            }
            if ctx.costs[ci] - ctx.costs[cur] <= slack + 0.01 {
                fitting = Some(ci);
                break;
            }
        }
    }
    let pick = fitting.or(cheapest)?;
    Some(ctx.cands[pick].id.clone())
}

// ---------------------------------------------------------------------------
// Swipe deck, search, price matrix
// ---------------------------------------------------------------------------

fn ingredient_names(r: &Recipe, pmap: &HashMap<String, Product>) -> Vec<String> {
    r.ingredients
        .iter()
        .filter_map(|i| pmap.get(&i.product).map(|p| p.name.clone()))
        .collect()
}

pub fn to_card(r: Recipe, pmap: &HashMap<String, Product>) -> SwipeCard {
    let ingredients = ingredient_names(&r, pmap);
    SwipeCard {
        id: r.id,
        name: r.name,
        emoji: r.emoji,
        image_key: r.image_key,
        category: r.category,
        kcal: r.kcal,
        time: r.prep_min + r.cook_min,
        diets: r.diets,
        ingredients,
    }
}

/// Cards the user has not swiped yet. Empty until the quiz is finished.
pub fn swipe_pool(a: &Profile, liked: &[String], rejected: &[String]) -> Vec<SwipeCard> {
    let pmap = product_map();
    let strict = filter_recipes(a);
    let mut cards: Vec<SwipeCard> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for r in strict
        .into_iter()
        .filter(|r| !liked.iter().any(|x| x == &r.id))
        .filter(|r| !rejected.iter().any(|x| x == &r.id))
    {
        if seen.insert(r.id.clone()) {
            cards.push(to_card(r, &pmap));
        }
    }
    cards
}

pub fn recipe_detail(id: &str) -> Option<Recipe> {
    data::recipes().into_iter().find(|r| r.id == id)
}

/// Deterministic recipe search: name, ingredients and tags, best match first.
pub fn search(a: &Profile, query: &str) -> Vec<Recipe> {
    let q = query.trim().to_lowercase();
    let pool = filter_recipes(a);
    if q.is_empty() {
        return pool;
    }
    let pmap = product_map();
    let mut scored: Vec<(i32, Recipe)> = Vec::new();
    for r in pool {
        let name = r.name.to_lowercase();
        let mut s = 0;
        if name.contains(&q) {
            s += 10;
        }
        for tok in q.split_whitespace() {
            if tok.len() >= 2 && name.contains(tok) {
                s += 5;
            }
        }
        for n in ingredient_names(&r, &pmap) {
            if n.to_lowercase().contains(&q) {
                s += 3;
            }
        }
        for t in r.diets.iter().chain(r.prefs.iter()) {
            if t.contains(&q) {
                s += 2;
            }
        }
        if s > 0 {
            scored.push((s, r));
        }
    }
    scored.sort_by(|x, y| y.0.cmp(&x.0));
    scored.into_iter().map(|x| x.1).collect()
}

/// Current price of every catalogue product in every store.
pub fn price_matrix(ov: &Overrides, store_id: &str) -> Vec<ProductRow> {
    let stores = data::stores();
    let sel = store_by_id(store_id);
    data::products()
        .into_iter()
        .map(|p| {
            let prices: Vec<StorePrice> = stores
                .iter()
                .map(|s| {
                    let (pr, old, live) = if s.id == sel.id {
                        unit_price(s, &p, ov)
                    } else {
                        (price(s, &p), 0.0, false)
                    };
                    StorePrice {
                        store_id: s.id.clone(),
                        name: s.name.clone(),
                        color: s.color.clone(),
                        price: pr,
                        old_price: old,
                        live,
                    }
                })
                .collect();
            ProductRow {
                id: p.id,
                name: p.name,
                emoji: p.emoji,
                unit: p.unit,
                category: p.category,
                prices,
            }
        })
        .collect()
}
