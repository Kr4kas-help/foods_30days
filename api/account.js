import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

let jwks;
function getJwks() {
  const url = process.env.NEON_AUTH_JWKS_URL;
  if (!url) throw new Error('NEON_AUTH_JWKS_URL is not configured');
  if (!jwks) jwks = createRemoteJWKSet(new URL(url));
  return jwks;
}

async function authenticatedUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  if (!baseUrl) throw new Error('NEON_AUTH_BASE_URL is not configured');
  const { payload } = await jwtVerify(token, getJwks(), {
    issuer: new URL(baseUrl).origin,
  });
  return typeof payload.sub === 'string' ? payload.sub : null;
}

function cleanString(value, max = 120) {
  if (typeof value !== 'string') return null;
  const valueTrimmed = value.trim();
  return valueTrimmed ? valueTrimmed.slice(0, max) : null;
}
function cleanArray(value, maxItems = 40) {
  if (!Array.isArray(value)) return [];
  return value.filter((v) => typeof v === 'string').slice(0, maxItems).map((v) => v.slice(0, 100));
}
function optionalPositiveInt(value, max) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
}
function optionalMoney(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 10000000 ? n : null;
}

function cleanPantryItems(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const legacyId = cleanString(item.legacy_id, 80);
    const productName = cleanString(item.product_name, 120);
    return legacyId && productName ? [{ legacy_id: legacyId, product_name: productName }] : [];
  });
}

function cleanWeeklyPlan(value) {
  if (!value || typeof value !== 'object' ||
      !Array.isArray(value.menu) || !Array.isArray(value.shopping)) return null;

  const menu = value.menu.slice(0, 120).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const day = Number(item.day_number);
    const meal = cleanString(item.meal_slot, 20);
    const name = cleanString(item.name_snapshot, 160);
    if (!Number.isInteger(day) || day < 1 || day > 14 ||
        !['breakfast', 'lunch', 'dinner', 'snack'].includes(meal) || !name) return [];
    return [{
      day_number: day,
      meal_slot: meal,
      recipe_legacy_id: cleanString(item.recipe_legacy_id, 100),
      name_snapshot: name,
      is_batch: item.is_batch === true,
      is_liked: item.is_liked === true,
    }];
  });

  const shopping = value.shopping.slice(0, 300).flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const productId = cleanString(item.product_legacy_id, 100);
    const name = cleanString(item.product_name_snapshot, 160);
    const quantity = Number(item.quantity);
    const unit = cleanString(item.unit, 30);
    if (!name || !Number.isFinite(quantity) || quantity <= 0 || !unit) return [];
    const unitPrice = optionalMoney(item.unit_price);
    const lineTotal = optionalMoney(item.line_total);
    return [{
      product_legacy_id: productId,
      product_name_snapshot: name,
      quantity,
      unit,
      unit_price: unitPrice,
      line_total: lineTotal,
      is_live: item.is_live === true,
      is_checked: item.is_checked === true,
      sort_order: Number.isInteger(Number(item.sort_order)) ? Math.max(0, Math.min(300, Number(item.sort_order))) : index,
    }];
  });

  const days = Number(value.days_count);
  return {
    title: cleanString(value.title, 120) || 'План питания',
    days_count: Number.isInteger(days) && days >= 1 && days <= 14 ? days : 7,
    budget_amount: optionalMoney(value.budget_amount),
    store_chain_id: cleanString(value.store_chain_id, 40),
    menu,
    shopping,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT');
    return json(res, 405, { error: 'Method not allowed' });
  }

  let userId;
  try {
    userId = await authenticatedUser(req);
  } catch (error) {
    console.error('account auth:', error?.message || error);
    return json(res, 401, { error: 'Invalid or expired session' });
  }
  if (!userId) return json(res, 401, { error: 'Authentication required' });
  if (!process.env.DATABASE_URL) return json(res, 503, { error: 'Database is not configured' });

  const sql = neon(process.env.DATABASE_URL);

  try {
    if (req.method === 'GET') {
      const [profiles, preferences, pantry, appState, weeklyPlan, shoppingList] = await Promise.all([
        sql`SELECT user_id, display_name, city, timezone, currency, created_at, updated_at
            FROM public.user_profiles WHERE user_id = ${userId} LIMIT 1`,
        sql`SELECT household_adults, household_children, meal_types, diet_tags, allergens,
                   disliked_ingredients, cooking_methods, calorie_target, weekly_budget,
                   selected_store_chain_id, selected_store_location_id, plan_days, updated_at
            FROM public.user_preferences WHERE user_id = ${userId} LIMIT 1`,
        sql`SELECT id, product_id,
                   CASE WHEN notes LIKE 'quiz-selection:%' THEN substring(notes FROM 16) ELSE NULL END AS legacy_id,
                   product_name, quantity, unit, expires_on, storage_location,
                   CASE WHEN notes LIKE 'quiz-selection:%' THEN NULL ELSE notes END AS notes,
                   created_at, updated_at
            FROM public.pantry_items WHERE user_id = ${userId}
            ORDER BY expires_on NULLS LAST, created_at DESC LIMIT 300`,
        sql`SELECT state, updated_at FROM public.user_app_state WHERE user_id = ${userId} LIMIT 1`,
        sql`SELECT wp.id, wp.title, wp.start_date, wp.days_count, wp.budget_amount, wp.currency,
                   wp.store_chain_id, wp.status, wp.generated_at, wp.updated_at,
                   COALESCE(jsonb_agg(jsonb_build_object(
                     'day_number', pm.day_number, 'meal_slot', pm.meal_slot,
                     'recipe_id', pm.recipe_id, 'name_snapshot', pm.name_snapshot,
                     'is_batch', pm.is_batch, 'is_liked', pm.is_liked
                   ) ORDER BY pm.day_number, pm.meal_slot, pm.slot_order)
                   FILTER (WHERE pm.id IS NOT NULL), '[]'::jsonb) AS meals
            FROM public.weekly_plans wp
            LEFT JOIN public.planned_meals pm ON pm.plan_id = wp.id
            WHERE wp.user_id = ${userId} AND wp.status <> 'archived'
            GROUP BY wp.id
            ORDER BY wp.updated_at DESC LIMIT 1`,
        sql`SELECT sl.id, sl.plan_id, sl.title, sl.status, sl.updated_at,
                   COALESCE(jsonb_agg(jsonb_build_object(
                     'product_id', sli.product_id, 'product_name', sli.product_name_snapshot,
                     'quantity', sli.quantity, 'unit', sli.unit, 'estimated_unit_price', sli.estimated_unit_price,
                     'observed_unit_price', sli.observed_unit_price, 'line_total', sli.line_total_snapshot,
                     'price_source', sli.price_source, 'is_checked', sli.is_checked,
                     'sort_order', sli.sort_order
                   ) ORDER BY sli.sort_order, sli.created_at)
                   FILTER (WHERE sli.id IS NOT NULL), '[]'::jsonb) AS items
            FROM public.shopping_lists sl
            LEFT JOIN public.shopping_list_items sli ON sli.shopping_list_id = sl.id
            WHERE sl.user_id = ${userId} AND sl.status <> 'archived'
            GROUP BY sl.id
            ORDER BY sl.updated_at DESC LIMIT 1`,
      ]);
      return json(res, 200, {
        profile: profiles[0] || null,
        preferences: preferences[0] || null,
        pantry,
        weekly_plan: weeklyPlan[0] || null,
        shopping_list: shoppingList[0] || null,
        app_state: appState[0]?.state || null,
        app_state_updated_at: appState[0]?.updated_at || null,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const profile = body.profile && typeof body.profile === 'object' ? body.profile : {};
    const prefs = body.preferences && typeof body.preferences === 'object' ? body.preferences : {};

    const appState = body.app_state && typeof body.app_state === 'object' ? body.app_state : null;
    const appStateJson = appState ? JSON.stringify(appState) : null;
    if (appStateJson && appStateJson.length > 1000000) {
      return json(res, 413, { error: 'Состояние приложения слишком большое' });
    }
    const pantryProvided = Array.isArray(body.pantry_items);
    const pantryItems = cleanPantryItems(body.pantry_items);
    const weeklyPlan = cleanWeeklyPlan(body.weekly_plan);
    const weeklyPlanJson = weeklyPlan ? JSON.stringify(weeklyPlan) : null;
    if (weeklyPlanJson && weeklyPlanJson.length > 500000) {
      return json(res, 413, { error: 'Недельный план слишком большой' });
    }

    const displayName = cleanString(profile.display_name, 80);
    const city = cleanString(profile.city, 120);
    const timezone = cleanString(profile.timezone, 80);
    const adults = optionalPositiveInt(prefs.household_adults ?? 1, 20) || 1;
    const childrenRaw = Number(prefs.household_children ?? 0);
    const children = Number.isInteger(childrenRaw) && childrenRaw >= 0 && childrenRaw <= 20 ? childrenRaw : 0;
    const mealTypes = cleanArray(prefs.meal_types ?? ['breakfast', 'lunch', 'dinner'], 4)
      .filter((v) => ['breakfast', 'lunch', 'dinner', 'snack'].includes(v));
    const dietTags = cleanArray(prefs.diet_tags);
    const allergens = cleanArray(prefs.allergens);
    const disliked = cleanArray(prefs.disliked_ingredients);
    const methods = cleanArray(prefs.cooking_methods);
    const calories = optionalPositiveInt(prefs.calorie_target, 10000);
    const budget = optionalMoney(prefs.weekly_budget);
    const storeId = cleanString(prefs.selected_store_chain_id, 40);
    const planDaysRaw = Number(prefs.plan_days ?? 7);
    const planDays = Number.isInteger(planDaysRaw) && planDaysRaw >= 1 && planDaysRaw <= 14 ? planDaysRaw : 7;

    const statements = [
      sql`INSERT INTO public.user_profiles (user_id, display_name, city, timezone)
          VALUES (${userId}, ${displayName}, ${city}, ${timezone})
          ON CONFLICT (user_id) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            city = EXCLUDED.city,
            timezone = EXCLUDED.timezone,
            updated_at = now()`,
      sql`INSERT INTO public.user_preferences
          (user_id, household_adults, household_children, meal_types, diet_tags, allergens,
           disliked_ingredients, cooking_methods, calorie_target, weekly_budget,
           selected_store_chain_id, plan_days)
          VALUES (${userId}, ${adults}, ${children}, ${mealTypes}, ${dietTags}, ${allergens},
                  ${disliked}, ${methods}, ${calories}, ${budget}, ${storeId}, ${planDays})
          ON CONFLICT (user_id) DO UPDATE SET
            household_adults = EXCLUDED.household_adults,
            household_children = EXCLUDED.household_children,
            meal_types = EXCLUDED.meal_types,
            diet_tags = EXCLUDED.diet_tags,
            allergens = EXCLUDED.allergens,
            disliked_ingredients = EXCLUDED.disliked_ingredients,
            cooking_methods = EXCLUDED.cooking_methods,
            calorie_target = EXCLUDED.calorie_target,
            weekly_budget = EXCLUDED.weekly_budget,
            selected_store_chain_id = EXCLUDED.selected_store_chain_id,
            plan_days = EXCLUDED.plan_days,
            updated_at = now()`,
      ...(appStateJson ? [sql`INSERT INTO public.user_app_state (user_id, state, updated_at)
          VALUES (${userId}, ${appStateJson}::jsonb, now())
          ON CONFLICT (user_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`] : []),
    ];

    if (pantryProvided) {
      statements.push(sql`DELETE FROM public.pantry_items
        WHERE user_id = ${userId} AND notes LIKE 'quiz-selection:%'`);
      if (pantryItems.length) {
        statements.push(sql`INSERT INTO public.pantry_items
            (user_id, product_id, product_name, quantity, unit, notes)
          SELECT ${userId}, p.id, item.product_name, 0, 'не указано',
                 'quiz-selection:' || item.legacy_id
          FROM jsonb_to_recordset(${JSON.stringify(pantryItems)}::jsonb)
            AS item(legacy_id text, product_name text)
          LEFT JOIN public.products p ON p.legacy_id = item.legacy_id`);
      }
    }

    if (weeklyPlan) {
      const menuJson = JSON.stringify(weeklyPlan.menu);
      const shoppingJson = JSON.stringify(weeklyPlan.shopping);

      // Keep one current plan per account. The profile upsert above runs in
      // this same transaction and serializes concurrent syncs for this user.
      statements.push(sql`UPDATE public.weekly_plans
        SET status = 'archived', updated_at = now()
        WHERE user_id = ${userId}
          AND status = 'active'
          AND id <> (
            SELECT id FROM public.weekly_plans
            WHERE user_id = ${userId} AND status = 'active'
            ORDER BY updated_at DESC LIMIT 1
          )`);

      statements.push(sql`UPDATE public.weekly_plans
        SET title = ${weeklyPlan.title},
            start_date = CURRENT_DATE,
            days_count = ${weeklyPlan.days_count},
            budget_amount = ${weeklyPlan.budget_amount},
            store_chain_id = CASE WHEN EXISTS (
              SELECT 1 FROM public.store_chains WHERE id = ${weeklyPlan.store_chain_id}
            ) THEN ${weeklyPlan.store_chain_id} ELSE NULL END,
            status = 'active',
            generation_source = 'engine',
            generated_at = now(),
            updated_at = now()
        WHERE id = (
          SELECT id FROM public.weekly_plans
          WHERE user_id = ${userId} AND status = 'active'
          ORDER BY updated_at DESC LIMIT 1
        )`);

      statements.push(sql`INSERT INTO public.weekly_plans
          (user_id, title, start_date, days_count, budget_amount, currency,
           store_chain_id, status, generation_source, generated_at)
        SELECT ${userId}, ${weeklyPlan.title}, CURRENT_DATE, ${weeklyPlan.days_count},
               ${weeklyPlan.budget_amount}, 'RUB',
               CASE WHEN EXISTS (
                 SELECT 1 FROM public.store_chains WHERE id = ${weeklyPlan.store_chain_id}
               ) THEN ${weeklyPlan.store_chain_id} ELSE NULL END,
               'active', 'engine', now()
        WHERE NOT EXISTS (
          SELECT 1 FROM public.weekly_plans WHERE user_id = ${userId} AND status = 'active'
        )`);

      statements.push(sql`DELETE FROM public.planned_meals
        WHERE plan_id = (
          SELECT id FROM public.weekly_plans
          WHERE user_id = ${userId} AND status = 'active'
          ORDER BY updated_at DESC LIMIT 1
        )`);

      statements.push(sql`INSERT INTO public.planned_meals
          (plan_id, day_number, meal_slot, slot_order, recipe_id, name_snapshot,
           servings, is_batch, is_liked)
        SELECT wp.id, item.day_number, item.meal_slot, 1, recipe.id,
               item.name_snapshot, 1, item.is_batch, item.is_liked
        FROM public.weekly_plans wp
        CROSS JOIN LATERAL jsonb_to_recordset(${menuJson}::jsonb) AS item(
          day_number integer, meal_slot text, recipe_legacy_id text,
          name_snapshot text, is_batch boolean, is_liked boolean
        )
        LEFT JOIN public.recipes recipe ON recipe.legacy_id = item.recipe_legacy_id
        WHERE wp.user_id = ${userId} AND wp.status = 'active'`);

      statements.push(sql`INSERT INTO public.shopping_lists (user_id, plan_id, title, status)
        SELECT ${userId}, wp.id, 'Список покупок', 'active'
        FROM public.weekly_plans wp
        WHERE wp.user_id = ${userId} AND wp.status = 'active'
        ON CONFLICT (plan_id) DO UPDATE SET
          title = EXCLUDED.title,
          status = 'active',
          updated_at = now()`);

      statements.push(sql`DELETE FROM public.shopping_list_items item
        USING public.shopping_lists list, public.weekly_plans plan
        WHERE item.shopping_list_id = list.id
          AND list.plan_id = plan.id
          AND plan.user_id = ${userId}
          AND plan.status = 'active'`);

      statements.push(sql`INSERT INTO public.shopping_list_items
          (shopping_list_id, product_id, product_name_snapshot, quantity, unit,
           estimated_unit_price, observed_unit_price, line_total_snapshot,
           price_source, is_checked, sort_order)
        SELECT list.id, product.id, item.product_name_snapshot, item.quantity, item.unit,
               CASE WHEN item.is_live THEN NULL ELSE item.unit_price END,
               CASE WHEN item.is_live THEN item.unit_price ELSE NULL END,
               item.line_total,
               CASE WHEN item.unit_price IS NULL THEN 'unknown'
                    WHEN item.is_live THEN 'live' ELSE 'model' END,
               item.is_checked, item.sort_order
        FROM public.shopping_lists list
        JOIN public.weekly_plans plan ON plan.id = list.plan_id
        CROSS JOIN LATERAL jsonb_to_recordset(${shoppingJson}::jsonb) AS item(
          product_legacy_id text, product_name_snapshot text, quantity numeric,
          unit text, unit_price numeric, line_total numeric,
          is_live boolean, is_checked boolean, sort_order integer
        )
        LEFT JOIN public.products product ON product.legacy_id = item.product_legacy_id
        WHERE plan.user_id = ${userId}
          AND plan.status = 'active'
          AND list.status = 'active'`);
    }

    await sql.transaction(statements);

    return json(res, 200, { ok: true });
  } catch (error) {
    console.error('account api:', error?.message || error);
    return json(res, 500, { error: 'Could not access account data' });
  }
}
