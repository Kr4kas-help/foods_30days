// Domain models for the "Лёгкость" engine.
// Everything is plain, `#[derive(Serialize/Deserialize)]` data so the same
// structs travel as JSON between the Rust/WASM engine and the JS view layer.

use serde::{Deserialize, Serialize};

/// A grocery chain whose current prices we analyse.
#[derive(Serialize, Deserialize, Clone)]
pub struct Store {
    pub id: String,
    pub name: String,
    pub color: String,
    /// Relative price level vs the catalog baseline (1.0 = average).
    pub factor: f64,
}

/// A purchasable product in the catalog.
#[derive(Serialize, Deserialize, Clone)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub unit: String,
    pub category: String,
    /// Baseline price (₽) used to derive per-store prices.
    pub base: f64,
    pub emoji: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Ingredient {
    pub product: String,
    pub qty: f64,
    pub unit: String,
}

/// A recipe / dish in the knowledge base.
#[derive(Serialize, Deserialize, Clone)]
pub struct Recipe {
    pub id: String,
    pub name: String,
    pub emoji: String,
    /// breakfast | lunch | dinner | snack
    pub category: String,
    /// diet tags: no_restrictions, vegetarian, vegan, fish_no_meat, keto,
    /// high_protein, small_portions, lean, mediterranean, home_cooking
    pub diets: Vec<String>,
    /// allergen tags present in the dish.
    pub allergens: Vec<String>,
    /// dislike tags that, if the user dislikes them, exclude this dish.
    pub dislikes: Vec<String>,
    /// cooking-style preference tags.
    pub prefs: Vec<String>,
    /// stove | oven | microwave | multicooker | toaster
    pub technique: String,
    pub prep_min: u32,
    pub cook_min: u32,
    pub kcal: u32,
    pub protein: f64,
    pub fat: f64,
    pub carbs: f64,
    /// number of persons the listed ingredients are calculated for.
    pub serves: f64,
    pub image_key: String,
    pub ingredients: Vec<Ingredient>,
    pub steps: Vec<String>,
}

/// A selectable option shown in a quiz grid.
#[derive(Serialize, Deserialize, Clone)]
pub struct OptionItem {
    pub id: String,
    pub label: String,
    pub emoji: String,
}

/// Static description of one quiz step (rendered by the JS layer).
#[derive(Serialize, Deserialize, Clone)]
pub struct StepDef {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    /// store | counters | checks | days | technique | diet | prefs
    /// | calories | allergies | dislikes | pantry | budget
    pub kind: String,
    pub options: Vec<OptionItem>,
    pub min: f64,
    pub max: f64,
    pub step_v: f64,
    pub default: String,
}

/// The current quiz step together with whatever the user already chose.
#[derive(Serialize, Deserialize, Clone)]
pub struct StepState {
    pub index: usize,
    pub total: usize,
    pub done: bool,
    pub def: StepDef,
    pub value: String,
}

/// One dish placed on the weekly plan.
#[derive(Serialize, Deserialize, Clone)]
pub struct MenuEntry {
    pub day: u32,
    pub meal: String,
    pub recipe_id: String,
    pub name: String,
    pub emoji: String,
    pub image_key: String,
    pub kcal: u32,
    pub time: u32,
    /// dish is cooked for several days ("готовка впрок").
    pub batch: bool,
    /// the user liked this dish in the swipe deck.
    pub liked: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ShopItem {
    pub product: String,
    pub name: String,
    pub emoji: String,
    pub qty: f64,
    pub unit: String,
    pub category: String,
    /// line total (qty × unit price), ₽
    pub price: f64,
    /// current unit price in the selected store, ₽
    pub unit_price: f64,
    /// regular (non-discounted) unit price, 0 when unknown
    pub old_unit_price: f64,
    /// true when the price came from the live store feed
    pub live: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct StoreCompare {
    pub store_id: String,
    pub name: String,
    pub color: String,
    pub total: f64,
    pub fits: bool,
    pub live: bool,
}

/// The full computed plan returned after generation.
#[derive(Serialize, Deserialize, Clone)]
pub struct PlanResult {
    pub store_id: String,
    pub budget: f64,
    pub total: f64,
    pub savings: f64,
    pub positions: usize,
    pub per_portion: f64,
    pub portions: u32,
    pub days: u32,
    /// true when even the cheapest possible week exceeds the budget
    pub over_budget: bool,
    /// meals with no dish that fits the constraints (e.g. no oven recipes)
    pub missing_meals: Vec<String>,
    /// how many liked dishes made it into the plan
    pub liked_used: u32,
    pub menu: Vec<MenuEntry>,
    pub shopping: Vec<ShopItem>,
    pub compare: Vec<StoreCompare>,
}

/// Compact card descriptor used by the swipe (dating-style) feature.
#[derive(Serialize, Deserialize, Clone)]
pub struct SwipeCard {
    pub id: String,
    pub name: String,
    pub emoji: String,
    pub image_key: String,
    pub category: String,
    pub kcal: u32,
    pub time: u32,
    pub diets: Vec<String>,
    /// human-readable ingredient names, for the card subtitle
    pub ingredients: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct StorePrice {
    pub store_id: String,
    pub name: String,
    pub color: String,
    pub price: f64,
    pub old_price: f64,
    pub live: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ProductRow {
    pub id: String,
    pub name: String,
    pub emoji: String,
    pub unit: String,
    pub category: String,
    pub prices: Vec<StorePrice>,
}
