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
      const [profiles, preferences, pantry, appState] = await Promise.all([
        sql`SELECT user_id, display_name, city, timezone, currency, created_at, updated_at
            FROM public.user_profiles WHERE user_id = ${userId} LIMIT 1`,
        sql`SELECT household_adults, household_children, meal_types, diet_tags, allergens,
                   disliked_ingredients, cooking_methods, calorie_target, weekly_budget,
                   selected_store_chain_id, selected_store_location_id, plan_days, updated_at
            FROM public.user_preferences WHERE user_id = ${userId} LIMIT 1`,
        sql`SELECT id, product_id, product_name, quantity, unit, expires_on, storage_location, notes,
                   created_at, updated_at
            FROM public.pantry_items WHERE user_id = ${userId}
            ORDER BY expires_on NULLS LAST, created_at DESC LIMIT 300`,
        sql`SELECT state, updated_at FROM public.user_app_state WHERE user_id = ${userId} LIMIT 1`,
      ]);
      return json(res, 200, {
        profile: profiles[0] || null,
        preferences: preferences[0] || null,
        pantry,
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

    await sql.transaction([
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
    ]);

    return json(res, 200, { ok: true });
  } catch (error) {
    console.error('account api:', error?.message || error);
    return json(res, 500, { error: 'Could not access account data' });
  }
}
