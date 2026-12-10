// WASM entry point. Exposes a small, JSON-in / JSON-out API that the JS view
// layer calls. All domain logic lives in `engine` and `data`; this module only
// wires it to the JavaScript world and keeps a tiny mutable App state.

mod data;
mod engine;
mod model;

use std::cell::RefCell;
use std::collections::HashMap;

use serde::Serialize;
use serde_json::json;
use wasm_bindgen::prelude::*;

use crate::engine::{Overrides, PriceOverride};
use crate::model::{PlanResult, StepState};

/// Steps that must have a non-empty answer before the user can continue.
const REQUIRED: [&str; 6] = ["store", "meals", "days", "technique", "diet", "allergies"];

struct App {
    step: usize,
    answers: HashMap<String, String>,
    overrides: Overrides,
    liked: Vec<String>,
    rejected: Vec<String>,
    swaps: HashMap<String, String>,
    variant: u32,
    quiz_done: bool,
    plus: bool,
    events: HashMap<String, u32>,
    store_picks: HashMap<String, u32>,
    budget_sum: f64,
    budget_n: u32,
}

impl App {
    fn new() -> Self {
        let mut answers = HashMap::new();
        for s in data::steps() {
            answers.insert(s.id.clone(), s.default.clone());
        }
        App {
            step: 0,
            answers,
            overrides: Overrides::new(),
            liked: Vec::new(),
            rejected: Vec::new(),
            swaps: HashMap::new(),
            variant: 0,
            quiz_done: false,
            plus: false,
            events: HashMap::new(),
            store_picks: HashMap::new(),
            budget_sum: 0.0,
            budget_n: 0,
        }
    }
}

thread_local! {
    static APP: RefCell<App> = RefCell::new(App::new());
}

fn to_json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "null".into())
}

fn parse_arr(s: &str) -> Vec<String> {
    match serde_json::from_str::<serde_json::Value>(s) {
        Ok(v) => v
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

/// "Нет аллергий" / "Без ограничений" are exclusive: picking one clears the
/// rest, picking anything else clears the exclusive option.
fn normalize_exclusive(old: &[String], new: &[String], excl: &str) -> Vec<String> {
    let had = old.iter().any(|x| x == excl);
    let has = new.iter().any(|x| x == excl);
    if has && new.len() > 1 {
        if had {
            new.iter().filter(|x| x.as_str() != excl).cloned().collect()
        } else {
            vec![excl.to_string()]
        }
    } else {
        new.to_vec()
    }
}

fn step_state(app: &App) -> StepState {
    let defs = data::steps();
    let total = defs.len();
    let idx = app.step.min(total.saturating_sub(1));
    StepState {
        index: idx,
        total,
        done: app.quiz_done,
        def: defs[idx].clone(),
        value: app.answers.get(&defs[idx].id).cloned().unwrap_or_default(),
    }
}

fn can_advance(app: &App) -> bool {
    let defs = data::steps();
    if app.step >= defs.len() {
        return false;
    }
    let def = &defs[app.step];
    if !REQUIRED.contains(&def.id.as_str()) {
        return true;
    }
    let v = app.answers.get(&def.id).cloned().unwrap_or_default();
    if def.kind == "store" {
        let t = v.trim_matches('"').trim().to_string();
        return !t.is_empty();
    }
    !parse_arr(&v).is_empty()
}

fn bump(app: &mut App, event: &str) {
    let e = app.events.entry(event.to_string()).or_insert(0);
    *e += 1;
}

fn parse_overrides(s: &str) -> Overrides {
    let mut out = Overrides::new();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(s) {
        if let Some(obj) = v.as_object() {
            for (k, val) in obj {
                let (price, old) = if let Some(n) = val.as_f64() {
                    (n, 0.0)
                } else if let Some(o) = val.as_object() {
                    (
                        o.get("price").and_then(|x| x.as_f64()).unwrap_or(0.0),
                        o.get("old").and_then(|x| x.as_f64()).unwrap_or(0.0),
                    )
                } else {
                    (0.0, 0.0)
                };
                if price > 0.0 {
                    out.insert(k.clone(), PriceOverride { price, old });
                }
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Quiz
// ---------------------------------------------------------------------------

#[wasm_bindgen]
pub fn meta() -> String {
    to_json(&json!({
        "steps": data::steps(),
        "stores": data::stores(),
        "recipes": data::recipes().len(),
        "products": data::products().len(),
    }))
}

#[wasm_bindgen]
pub fn step() -> String {
    APP.with(|cell| to_json(&step_state(&cell.borrow())))
}

#[wasm_bindgen]
pub fn set_value(index: u32, value: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        let defs = data::steps();
        if let Some(def) = defs.get(index as usize) {
            let mut v = value.to_string();
            if def.id == "allergies" || def.id == "diet" {
                let excl = if def.id == "allergies" {
                    "none"
                } else {
                    "no_restrictions"
                };
                let old = app
                    .answers
                    .get(&def.id)
                    .map(|s| parse_arr(s))
                    .unwrap_or_default();
                let new = normalize_exclusive(&old, &parse_arr(&v), excl);
                v = serde_json::to_string(&new).unwrap_or_else(|_| "[]".into());
            }
            app.answers.insert(def.id.clone(), v);
        }
        to_json(&step_state(&app))
    })
}

#[wasm_bindgen]
pub fn next() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        let total = data::steps().len();
        if !can_advance(&app) {
            return to_json(&step_state(&app));
        }
        if app.step + 1 >= total {
            app.quiz_done = true;
            bump(&mut app, "quiz_complete");
            return json!({ "done": true }).to_string();
        }
        app.step += 1;
        to_json(&step_state(&app))
    })
}

#[wasm_bindgen]
pub fn back() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        if app.step > 0 {
            app.step -= 1;
        }
        to_json(&step_state(&app))
    })
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

/// Live prices fetched by the serverless proxy: {"chicken": {"price": 299.9, "old": 349.9}}
#[wasm_bindgen]
pub fn set_prices(json: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        app.overrides = parse_overrides(json);
        to_json(&json!({ "applied": app.overrides.len() }))
    })
}

#[wasm_bindgen]
pub fn price_matrix() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let p = engine::profile(&app.answers);
        to_json(&engine::price_matrix(&app.overrides, &p.store_id))
    })
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

fn plan(app: &App) -> PlanResult {
    let p = engine::profile(&app.answers);
    engine::generate(
        &p,
        &app.overrides,
        &app.liked,
        &app.rejected,
        &app.swaps,
        app.variant,
    )
}

#[wasm_bindgen]
pub fn generate() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        let res = plan(&app);
        bump(&mut app, "plan_generated");
        let sid = res.store_id.clone();
        *app.store_picks.entry(sid).or_insert(0) += 1;
        app.budget_sum += res.budget;
        app.budget_n += 1;
        to_json(&res)
    })
}

/// Live estimate while the user drags the budget slider.
#[wasm_bindgen]
pub fn preview(budget: f64) -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let mut answers = app.answers.clone();
        answers.insert("budget".to_string(), budget.to_string());
        let p = engine::profile(&answers);
        let res = engine::generate(
            &p,
            &app.overrides,
            &app.liked,
            &app.rejected,
            &app.swaps,
            app.variant,
        );
        to_json(&res)
    })
}

/// Instant replacement of one dish ("Заменить") without rebuilding the week.
#[wasm_bindgen]
pub fn replace(day: u32, meal: &str, current: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        let p = engine::profile(&app.answers);
        if let Some(id) = engine::pick_replacement(
            &p,
            &app.overrides,
            &app.liked,
            &app.rejected,
            &app.swaps,
            app.variant,
            day,
            meal,
            current,
        ) {
            app.swaps.insert(format!("{}-{}", day, meal), id);
        }
        bump(&mut app, "replace");
        let res = plan(&app);
        to_json(&res)
    })
}

/// A completely different week with the same settings.
#[wasm_bindgen]
pub fn rebuild() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        app.swaps.clear();
        app.variant = app.variant.wrapping_add(1);
        bump(&mut app, "rebuild");
        let res = plan(&app);
        to_json(&res)
    })
}

#[wasm_bindgen]
pub fn recipe_detail(id: &str) -> String {
    match engine::recipe_detail(id) {
        Some(r) => to_json(&r),
        None => "{}".into(),
    }
}

/// How many dishes fit the current answers with every constraint applied.
/// The quiz shows this live, so the user sees what their choices leave.
#[wasm_bindgen]
pub fn pool() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let p = engine::profile(&app.answers);
        let mut meals: HashMap<String, usize> = HashMap::new();
        let mut total = 0usize;
        for r in engine::filter_recipes(&p) {
            *meals.entry(r.category.clone()).or_insert(0) += 1;
            total += 1;
        }
        to_json(&json!({
            "total": total,
            "all": data::recipes().len(),
            "meals": meals,
        }))
    })
}

#[wasm_bindgen]
pub fn search(query: &str) -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let p = engine::profile(&app.answers);
        to_json(&engine::search(&p, query))
    })
}

// ---------------------------------------------------------------------------
// Swipe deck (available only after the quiz is finished)
// ---------------------------------------------------------------------------

#[wasm_bindgen]
pub fn swipe_pool() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        if !app.quiz_done {
            return "[]".into();
        }
        let p = engine::profile(&app.answers);
        to_json(&engine::swipe_pool(&p, &app.liked, &app.rejected))
    })
}

#[wasm_bindgen]
pub fn swipe(id: &str, right: bool) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        if !app.quiz_done {
            return json!({ "error": "quiz_not_finished" }).to_string();
        }
        if right {
            if !app.liked.iter().any(|x| x == id) {
                app.liked.push(id.to_string());
            }
            bump(&mut app, "swipe_right");
        } else {
            if !app.rejected.iter().any(|x| x == id) {
                app.rejected.push(id.to_string());
            }
            bump(&mut app, "swipe_left");
        }
        to_json(&json!({
            "liked": app.liked.len(),
            "rejected": app.rejected.len(),
        }))
    })
}

/// Remove a dish from "Сохранённые блюда".
#[wasm_bindgen]
pub fn unsave(id: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        app.liked.retain(|x| x != id);
        to_json(&json!({ "liked": app.liked.len() }))
    })
}

/// Bring back every dish that was swiped left.
#[wasm_bindgen]
pub fn clear_rejected() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        app.rejected.clear();
        to_json(&json!({ "rejected": 0 }))
    })
}

/// Full recipes of everything the user swiped right on.
#[wasm_bindgen]
pub fn saved() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let list: Vec<_> = app
            .liked
            .iter()
            .filter_map(|id| engine::recipe_detail(id))
            .collect();
        to_json(&list)
    })
}

// ---------------------------------------------------------------------------
// Subscription, persistence, analytics
// ---------------------------------------------------------------------------

#[wasm_bindgen]
pub fn set_plus(on: bool) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        app.plus = on;
        if on {
            bump(&mut app, "plus_activated");
        }
        to_json(&json!({ "plus": app.plus }))
    })
}

#[wasm_bindgen]
pub fn track(event: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        bump(&mut app, event);
        "ok".into()
    })
}

#[wasm_bindgen]
pub fn state() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        to_json(&json!({
            "step": app.step,
            "answers": app.answers,
            "liked": app.liked,
            "rejected": app.rejected,
            "swaps": app.swaps,
            "variant": app.variant,
            "quiz_done": app.quiz_done,
            "plus": app.plus,
        }))
    })
}

fn ids_from(v: &serde_json::Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

#[wasm_bindgen]
pub fn restore(json: &str) -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(json) {
            if let Some(n) = v.get("step").and_then(|x| x.as_u64()) {
                app.step = (n as usize).min(data::steps().len().saturating_sub(1));
            }
            if let Some(obj) = v.get("answers").and_then(|x| x.as_object()) {
                for (k, val) in obj {
                    if let Some(s) = val.as_str() {
                        app.answers.insert(k.clone(), s.to_string());
                    }
                }
            }
            app.liked = ids_from(&v, "liked");
            app.rejected = ids_from(&v, "rejected");
            if let Some(obj) = v.get("swaps").and_then(|x| x.as_object()) {
                app.swaps.clear();
                for (k, val) in obj {
                    if let Some(s) = val.as_str() {
                        app.swaps.insert(k.clone(), s.to_string());
                    }
                }
            }
            if let Some(n) = v.get("variant").and_then(|x| x.as_u64()) {
                app.variant = n as u32;
            }
            if let Some(b) = v.get("quiz_done").and_then(|x| x.as_bool()) {
                app.quiz_done = b;
            }
            if let Some(b) = v.get("plus").and_then(|x| x.as_bool()) {
                app.plus = b;
            }
        }
        to_json(&step_state(&app))
    })
}

#[wasm_bindgen]
pub fn reset() -> String {
    APP.with(|cell| {
        let mut app = cell.borrow_mut();
        let events = std::mem::take(&mut app.events);
        let picks = std::mem::take(&mut app.store_picks);
        let (bs, bn) = (app.budget_sum, app.budget_n);
        *app = App::new();
        app.events = events;
        app.store_picks = picks;
        app.budget_sum = bs;
        app.budget_n = bn;
        to_json(&step_state(&app))
    })
}

#[wasm_bindgen]
pub fn analytics() -> String {
    APP.with(|cell| {
        let app = cell.borrow();
        let ev = |k: &str| -> u32 { app.events.get(k).copied().unwrap_or(0) };
        let starts = ev("quiz_start").max(1);
        let completes = ev("quiz_complete");
        let mut stores: Vec<(String, u32)> = app
            .store_picks
            .iter()
            .map(|(k, v)| (k.clone(), *v))
            .collect();
        stores.sort_by(|a, b| b.1.cmp(&a.1));
        let picks_total: u32 = stores.iter().map(|x| x.1).sum();
        let stores_json: Vec<serde_json::Value> = stores
            .iter()
            .map(|(k, v)| {
                json!({
                    "store": k,
                    "picks": v,
                    "share": if picks_total > 0 { (*v as f64) / (picks_total as f64) } else { 0.0 },
                })
            })
            .collect();
        to_json(&json!({
            "funnel": {
                "quiz_start": ev("quiz_start"),
                "quiz_complete": completes,
                "plan_generated": ev("plan_generated"),
                "shoplist_open": ev("shoplist_open"),
                "recipe_open": ev("recipe_open"),
                "paywall_open": ev("paywall_open"),
            },
            "completion_rate": (completes as f64) / (starts as f64),
            "stores": stores_json,
            "avg_budget": if app.budget_n > 0 { app.budget_sum / (app.budget_n as f64) } else { 0.0 },
            "swipes": { "right": ev("swipe_right"), "left": ev("swipe_left") },
            "replacements": ev("replace"),
            "rebuilds": ev("rebuild"),
            "liked": app.liked.len(),
        }))
    })
}
