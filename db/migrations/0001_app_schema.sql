CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version text PRIMARY KEY,
  description text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.store_chains (
  id text PRIMARY KEY,
  name text NOT NULL,
  brand_color varchar(7),
  website_url text,
  logo_url text,
  price_support_status text NOT NULL DEFAULT 'model_only'
    CHECK (price_support_status IN ('live', 'partial', 'model_only', 'disabled')),
  is_enabled boolean NOT NULL DEFAULT true,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.store_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_chain_id text NOT NULL REFERENCES public.store_chains(id) ON DELETE RESTRICT,
  external_store_id text,
  name text,
  city text NOT NULL,
  address text NOT NULL,
  postal_code text,
  latitude numeric(9,6),
  longitude numeric(9,6),
  is_active boolean NOT NULL DEFAULT true,
  last_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  UNIQUE (store_chain_id, external_store_id)
);

CREATE INDEX IF NOT EXISTS store_locations_city_idx
  ON public.store_locations (city, store_chain_id)
  WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.product_categories (
  id text PRIMARY KEY,
  parent_id text REFERENCES public.product_categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  sort_order smallint NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  category_id text REFERENCES public.product_categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  canonical_unit text NOT NULL,
  legacy_unit text,
  model_base_price numeric(12,4),
  emoji text,
  image_url text,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (model_base_price IS NULL OR model_base_price >= 0),
  CHECK (canonical_unit IN ('g', 'ml', 'pcs'))
);

CREATE INDEX IF NOT EXISTS products_category_idx
  ON public.products (category_id, name)
  WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  store_chain_id text NOT NULL REFERENCES public.store_chains(id) ON DELETE RESTRICT,
  store_location_id uuid REFERENCES public.store_locations(id) ON DELETE SET NULL,
  external_id text,
  gtin text,
  brand text,
  display_name text NOT NULL,
  package_quantity numeric(12,3) NOT NULL,
  package_unit text NOT NULL,
  image_url text,
  product_url text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (package_quantity > 0),
  CHECK (gtin IS NULL OR gtin ~ '^[0-9]{8,14}$')
);

CREATE INDEX IF NOT EXISTS store_products_product_idx
  ON public.store_products (product_id, store_chain_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS store_products_gtin_idx
  ON public.store_products (gtin)
  WHERE gtin IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS store_products_external_global_uq
  ON public.store_products (store_chain_id, external_id)
  WHERE store_location_id IS NULL AND external_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS store_products_external_location_uq
  ON public.store_products (store_chain_id, store_location_id, external_id)
  WHERE store_location_id IS NOT NULL AND external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.price_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_product_id uuid NOT NULL REFERENCES public.store_products(id) ON DELETE CASCADE,
  store_location_id uuid REFERENCES public.store_locations(id) ON DELETE SET NULL,
  price_amount numeric(12,2) NOT NULL,
  old_price_amount numeric(12,2),
  currency char(3) NOT NULL DEFAULT 'RUB',
  price_type text NOT NULL DEFAULT 'regular'
    CHECK (price_type IN ('regular', 'promo', 'clearance')),
  availability text NOT NULL DEFAULT 'unknown'
    CHECK (availability IN ('in_stock', 'out_of_stock', 'unknown')),
  source_type text NOT NULL
    CHECK (source_type IN ('live_api', 'official_import', 'manual')),
  source_reference text,
  observed_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (price_amount >= 0),
  CHECK (old_price_amount IS NULL OR old_price_amount >= 0)
);

CREATE INDEX IF NOT EXISTS price_observations_latest_idx
  ON public.price_observations (store_product_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS price_observations_location_idx
  ON public.price_observations (store_location_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS public.recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  slug text UNIQUE,
  name text NOT NULL,
  description text,
  meal_type text NOT NULL
    CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  diet_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  allergens text[] NOT NULL DEFAULT ARRAY[]::text[],
  dislike_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  cooking_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  technique text,
  prep_minutes smallint,
  cook_minutes smallint,
  kcal integer,
  protein numeric(8,2),
  fat numeric(8,2),
  carbs numeric(8,2),
  servings numeric(6,2) NOT NULL DEFAULT 1,
  image_key text,
  image_url text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (servings > 0),
  CHECK (prep_minutes IS NULL OR prep_minutes >= 0),
  CHECK (cook_minutes IS NULL OR cook_minutes >= 0),
  CHECK (kcal IS NULL OR kcal >= 0)
);

CREATE INDEX IF NOT EXISTS recipes_status_meal_type_idx
  ON public.recipes (status, meal_type);

CREATE TABLE IF NOT EXISTS public.recipe_ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  legacy_product_id text,
  ingredient_name text NOT NULL,
  quantity numeric(12,3) NOT NULL,
  unit text NOT NULL,
  is_optional boolean NOT NULL DEFAULT false,
  note text,
  sort_order smallint NOT NULL DEFAULT 0,
  CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS recipe_ingredients_recipe_idx
  ON public.recipe_ingredients (recipe_id, sort_order);

CREATE INDEX IF NOT EXISTS recipe_ingredients_product_idx
  ON public.recipe_ingredients (product_id)
  WHERE product_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.recipe_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  position smallint NOT NULL,
  instruction text NOT NULL,
  UNIQUE (recipe_id, position),
  CHECK (position > 0)
);

CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  display_name text,
  city text,
  timezone text,
  currency char(3) NOT NULL DEFAULT 'RUB',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  household_adults smallint NOT NULL DEFAULT 1,
  household_children smallint NOT NULL DEFAULT 0,
  meal_types text[] NOT NULL DEFAULT ARRAY['breakfast', 'lunch', 'dinner']::text[],
  diet_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  allergens text[] NOT NULL DEFAULT ARRAY[]::text[],
  disliked_ingredients text[] NOT NULL DEFAULT ARRAY[]::text[],
  cooking_methods text[] NOT NULL DEFAULT ARRAY[]::text[],
  calorie_target integer,
  weekly_budget numeric(12,2),
  selected_store_chain_id text REFERENCES public.store_chains(id) ON DELETE SET NULL,
  selected_store_location_id uuid REFERENCES public.store_locations(id) ON DELETE SET NULL,
  plan_days smallint NOT NULL DEFAULT 7,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (household_adults >= 1),
  CHECK (household_children >= 0),
  CHECK (calorie_target IS NULL OR calorie_target > 0),
  CHECK (weekly_budget IS NULL OR weekly_budget >= 0),
  CHECK (plan_days BETWEEN 1 AND 14)
);

CREATE TABLE IF NOT EXISTS public.pantry_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  quantity numeric(12,3) NOT NULL,
  unit text NOT NULL,
  expires_on date,
  storage_location text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (quantity >= 0)
);

CREATE INDEX IF NOT EXISTS pantry_items_user_idx
  ON public.pantry_items (user_id, expires_on);

CREATE TABLE IF NOT EXISTS public.weekly_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  title text,
  start_date date NOT NULL,
  days_count smallint NOT NULL DEFAULT 7,
  budget_amount numeric(12,2),
  currency char(3) NOT NULL DEFAULT 'RUB',
  store_chain_id text REFERENCES public.store_chains(id) ON DELETE SET NULL,
  store_location_id uuid REFERENCES public.store_locations(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'completed', 'archived')),
  generation_source text NOT NULL DEFAULT 'engine',
  generated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (days_count BETWEEN 1 AND 14),
  CHECK (budget_amount IS NULL OR budget_amount >= 0)
);

CREATE INDEX IF NOT EXISTS weekly_plans_user_date_idx
  ON public.weekly_plans (user_id, start_date DESC);

CREATE TABLE IF NOT EXISTS public.planned_meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.weekly_plans(id) ON DELETE CASCADE,
  day_number smallint NOT NULL,
  meal_slot text NOT NULL
    CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snack')),
  slot_order smallint NOT NULL DEFAULT 1,
  recipe_id uuid REFERENCES public.recipes(id) ON DELETE SET NULL,
  name_snapshot text NOT NULL,
  servings numeric(6,2) NOT NULL DEFAULT 1,
  is_batch boolean NOT NULL DEFAULT false,
  is_liked boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, day_number, meal_slot, slot_order),
  CHECK (day_number BETWEEN 1 AND 14),
  CHECK (slot_order > 0),
  CHECK (servings > 0)
);

CREATE INDEX IF NOT EXISTS planned_meals_plan_idx
  ON public.planned_meals (plan_id, day_number, meal_slot);

CREATE TABLE IF NOT EXISTS public.shopping_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  plan_id uuid UNIQUE REFERENCES public.weekly_plans(id) ON DELETE SET NULL,
  title text,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shopping_lists_user_idx
  ON public.shopping_lists (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.shopping_list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shopping_list_id uuid NOT NULL REFERENCES public.shopping_lists(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  store_product_id uuid REFERENCES public.store_products(id) ON DELETE SET NULL,
  product_name_snapshot text NOT NULL,
  quantity numeric(12,3) NOT NULL,
  unit text NOT NULL,
  package_count numeric(12,3),
  estimated_unit_price numeric(12,2),
  observed_unit_price numeric(12,2),
  line_total_snapshot numeric(12,2),
  price_source text NOT NULL DEFAULT 'unknown'
    CHECK (price_source IN ('live', 'model', 'manual', 'unknown')),
  is_checked boolean NOT NULL DEFAULT false,
  sort_order smallint NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (quantity > 0),
  CHECK (package_count IS NULL OR package_count >= 0),
  CHECK (estimated_unit_price IS NULL OR estimated_unit_price >= 0),
  CHECK (observed_unit_price IS NULL OR observed_unit_price >= 0),
  CHECK (line_total_snapshot IS NULL OR line_total_snapshot >= 0)
);

CREATE INDEX IF NOT EXISTS shopping_list_items_list_idx
  ON public.shopping_list_items (shopping_list_id, sort_order);

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  code text PRIMARY KEY,
  name text NOT NULL,
  price_minor integer NOT NULL,
  currency char(3) NOT NULL DEFAULT 'RUB',
  billing_interval text NOT NULL
    CHECK (billing_interval IN ('month', 'year')),
  trial_days smallint NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (price_minor >= 0),
  CHECK (trial_days BETWEEN 0 AND 90)
);

CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES public.subscription_plans(code) ON DELETE RESTRICT,
  provider text NOT NULL,
  provider_customer_id text,
  provider_subscription_id text,
  status text NOT NULL
    CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'incomplete', 'expired')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_starts_at timestamptz,
  current_period_ends_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_subscriptions_user_idx
  ON public.user_subscriptions (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS user_subscriptions_provider_id_uq
  ON public.user_subscriptions (provider, provider_subscription_id)
  WHERE provider_subscription_id IS NOT NULL;

INSERT INTO public.store_chains
  (id, name, brand_color, price_support_status, is_enabled, sort_order)
VALUES
  ('magnit', 'Магнит', '#E3122B', 'partial', true, 1),
  ('pyaterochka', 'Пятёрочка', '#F36C21', 'model_only', true, 2),
  ('chizhik', 'Чижик', '#1AA3A3', 'model_only', true, 3),
  ('diksi', 'Дикси', '#7A3FB0', 'model_only', true, 4),
  ('perekrestok', 'Перекрёсток', '#E4002B', 'model_only', true, 5),
  ('lenta', 'Лента', '#ED1C24', 'model_only', true, 6),
  ('auchan', 'Ашан', '#E2001A', 'model_only', true, 7),
  ('vkusvill', 'ВкусВилл', '#2E7D32', 'partial', true, 8),
  ('svetofor', 'Светофор', '#FFD200', 'model_only', true, 9),
  ('verniy', 'Верный', '#0061A8', 'model_only', true, 10),
  ('monetka', 'Монетка', '#C8102E', 'model_only', true, 11),
  ('okei', 'Окей', '#009CDE', 'model_only', true, 12),
  ('globus', 'Глобус', '#005BAC', 'model_only', true, 13)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.subscription_plans
  (code, name, price_minor, currency, billing_interval, trial_days, is_active)
VALUES
  ('plus_monthly', 'Лёгкость Плюс — 1 месяц', 29900, 'RUB', 'month', 7, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.schema_migrations (version, description)
VALUES ('0001_app_schema', 'Initial application schema for catalog, recipes, plans, pantry and subscriptions')
ON CONFLICT (version) DO NOTHING;
